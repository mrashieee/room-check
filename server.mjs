/*
 * Room Check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { COLOR_KEYS, normalizeHex, normalizeTheme } from "./public/theme-config.js";
import {
  AUTH_FILE,
  DATA_DIR,
  HOST_BIND,
  IS_PUBLIC,
  JOIN_URL,
  PORT,
  PUBLIC_DIR,
  PUBLIC_URL,
  ROOT,
  SESSION_MAX_AGE_SEC,
  SETUP_CODE_ALPHABET,
  SCRYPT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SESSION_SECRET_FILE,
  THEME_LOGO_MAX_BYTES,
  THEME_LOGO_TYPES,
  TRUST_PROXY,
} from "./server/config.mjs";
import { cleanString, personalState, presentationSlidePath } from "./server/domain.mjs";
import { normalizeHostProfile, normalizeProfile } from "./public/profile-config.js";
import { HttpError } from "./server/errors.mjs";
import { registerRoutes } from "./server/routes.mjs";
import { broadcastState, getStateRev, setBroadcastSender, stopBroadcast } from "./server/events.mjs";
import {
  cancelScheduledSave,
  fsyncDirectorySync,
  fsyncFileSync,
  loadCustomPalettes,
  loadState,
  persistCustomPalettes,
  persistStateSync,
  scheduleSave,
} from "./server/persistence.mjs";
import { palettes, state } from "./server/runtime.mjs";
import { publicState } from "./server/view.mjs";
import {
  armRevealTimer,
  armSurveyTimer,
  armTieBreakTimer,
  advanceSession,
  clearInteractionTimers,
  closeSurvey,
  endPresentationInteraction,
  endRoomSession,
  endSession,
  openRound,
  resetRound,
  revealRound,
  startPresentationInteraction,
  startSession,
  startSurvey,
  submitSurveyAnswer,
} from "./server/interactions.mjs";
import {
  addPresentationSlide,
  controlPresentation,
  convertOfficePresentation,
  createPresentation,
  deletePresentationSlide,
  discardPresentationDeck,
  ensureRichBridge,
  importRichPresentation,
  prunePresentationFiles,
  richHtmlPath,
  startPresentation,
  syncRichPresentation,
} from "./server/presentation.mjs";

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
try {
  fs.chmodSync(DATA_DIR, 0o700);
} catch {
  // A mounted volume may manage its own permissions.
}

let SESSION_SECRET = String(process.env.SESSION_SECRET || "").trim() || null;
if (SESSION_SECRET && SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters. Unset it to auto-generate one.");
}
let authRecord = null;
let setupCode = null;
let setupInFlight = false;

let shuttingDown = false;

function controllerAuthorized(req) {
  if (isHostAuthed(req)) return true;
  const token = String(req.headers["x-controller-token"] || req.query?.token || "");
  const expected = state.presentation?.controllerToken || "";
  return Boolean(
    token &&
      expected &&
      state.presentation &&
      (state.presentation.status === "live" || state.presentation.status === "ready") &&
      safeEqualText(token, expected),
  );
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(raw);
    } catch {
      cookies[key] = raw;
    }
  }
  return cookies;
}

function signSession(expires) {
  const payload = `${expires}.${authRecord.sessionId}`;
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return payload + "." + signature;
}

function verifySession(value) {
  if (typeof value !== "string" || !authRecord) return false;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const expires = Number(parts[0]);
  if (!Number.isFinite(expires) || expires <= Date.now()) return false;
  if (parts[1] !== authRecord.sessionId) return false;
  const payload = parts[0] + "." + parts[1];
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const actualBuffer = Buffer.from(parts[2]);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function isHostAuthed(req) {
  return Boolean(authRecord) && verifySession(parseCookies(req).roomcheck_host);
}

function setHostCookie(req, res) {
  const expires = Date.now() + SESSION_MAX_AGE_SEC * 1000;
  const cookie = [
    "roomcheck_host=" + encodeURIComponent(signSession(expires)),
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + SESSION_MAX_AGE_SEC,
  ];
  if (requestIsSecure(req)) cookie.push("Secure");
  res.setHeader("Set-Cookie", cookie.join("; "));
}

function clearHostCookie(req, res) {
  const cookie = ["roomcheck_host=", "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (requestIsSecure(req)) cookie.push("Secure");
  res.setHeader("Set-Cookie", cookie.join("; "));
}

function requestIsSecure(req) {
  if (req.secure) return true;
  // Only trust forwarding headers from a loopback proxy. PUBLIC_URL alone is
  // not proof that this particular request arrived over HTTPS; trusting it
  // would set a Secure cookie on a browser that opened the LAN URL over HTTP.
  if (!directPeerIsLoopback(req)) return false;
  const forwarded = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  return forwarded === "https";
}

function safeEqualText(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function normalizeSetupCode(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function generateSetupCode() {
  let code = "";
  for (let index = 0; index < 8; index += 1) {
    code += SETUP_CODE_ALPHABET[crypto.randomInt(SETUP_CODE_ALPHABET.length)];
  }
  return code.slice(0, 4) + "-" + code.slice(4);
}

function setupCodeMatches(candidate) {
  if (!setupCode) return false;
  return safeEqualText(normalizeSetupCode(candidate), normalizeSetupCode(setupCode));
}

function validPassword(password) {
  if (typeof password !== "string") return "Enter a password.";
  if (password.trim().length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Keep the password under ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return "";
}

function ensureSessionSecret() {
  if (SESSION_SECRET) return SESSION_SECRET;

  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const saved = fs.readFileSync(SESSION_SECRET_FILE, "utf8").trim();
      if (saved.length >= 32) {
        SESSION_SECRET = saved;
        return SESSION_SECRET;
      }
    }

    const generated = crypto.randomBytes(32).toString("hex");
    const temp = SESSION_SECRET_FILE + ".tmp";
    fs.writeFileSync(temp, generated + "\n", { mode: 0o600 });
    try {
      fs.chmodSync(temp, 0o600);
    } catch {
      // Some filesystems do not support chmod.
    }
    fsyncFileSync(temp);
    fs.renameSync(temp, SESSION_SECRET_FILE);
    fsyncDirectorySync(DATA_DIR);
    SESSION_SECRET = generated;
    return SESSION_SECRET;
  } catch (error) {
    console.warn("Could not persist the session secret:", error.message);
    SESSION_SECRET = crypto.randomBytes(32).toString("hex");
    return SESSION_SECRET;
  }
}

function isValidAuthRecord(record) {
  if (!record || typeof record !== "object" || record.version !== 1) return false;
  if (typeof record.sessionId !== "string" || record.sessionId.length < 16) return false;
  const password = record.password;
  if (!password || typeof password !== "object") return false;
  if (password.algorithm !== "scrypt") return false;
  if (password.N !== SCRYPT.N || password.r !== SCRYPT.r || password.p !== SCRYPT.p) return false;
  if (password.keylen !== SCRYPT.keylen) return false;
  if (typeof password.salt !== "string" || typeof password.hash !== "string") return false;
  const salt = Buffer.from(password.salt, "base64");
  const hash = Buffer.from(password.hash, "base64");
  return salt.length >= 16 && hash.length === SCRYPT.keylen;
}

function readAuthRecord() {
  if (!fs.existsSync(AUTH_FILE)) return null;
  try {
    const record = JSON.parse(fs.readFileSync(AUTH_FILE, "utf8"));
    if (!isValidAuthRecord(record)) {
      console.warn("The saved host password file is invalid. First-run setup will be available.");
      return null;
    }
    return record;
  } catch (error) {
    console.warn("Could not read the host password file:", error.message);
    return null;
  }
}

function initAuth() {
  ensureSessionSecret();
  authRecord = readAuthRecord();
  setupCode = authRecord ? null : generateSetupCode();
}

function scryptPassword(password, salt, keylen) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      keylen,
      { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(derivedKey);
      },
    );
  });
}

async function createAuthRecord(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptPassword(password, salt, SCRYPT.keylen);
  return {
    version: 1,
    sessionId: crypto.randomBytes(18).toString("base64url"),
    password: {
      algorithm: "scrypt",
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
      keylen: SCRYPT.keylen,
      salt: salt.toString("base64"),
      hash: hash.toString("base64"),
    },
    createdAt: new Date().toISOString(),
  };
}

async function verifyPassword(password) {
  if (!isValidAuthRecord(authRecord)) return false;
  if (typeof password !== "string" || password.length > PASSWORD_MAX_LENGTH) return false;
  try {
    const salt = Buffer.from(authRecord.password.salt, "base64");
    const expected = Buffer.from(authRecord.password.hash, "base64");
    const actual = await scryptPassword(password, salt, authRecord.password.keylen);
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

async function revokeHostSessions() {
  if (!authRecord) return;
  authRecord = {
    ...authRecord,
    sessionId: crypto.randomBytes(18).toString("base64url"),
  };
  await saveAuthRecord(authRecord);
}

async function saveAuthRecord(record) {
  const temp = AUTH_FILE + ".tmp";
  await fs.promises.writeFile(temp, JSON.stringify(record, null, 2) + "\n", { mode: 0o600 });
  try {
    await fs.promises.chmod(temp, 0o600);
  } catch {
    // Some filesystems do not support chmod.
  }
  try {
    const fd = await fs.promises.open(temp, "r");
    try {
      await fd.sync();
    } finally {
      await fd.close();
    }
  } catch {
    // Best effort; the rename still applies.
  }
  await fs.promises.rename(temp, AUTH_FILE);
  try {
    const dirFd = await fs.promises.open(DATA_DIR, "r");
    try {
      await dirFd.sync();
    } finally {
      await dirFd.close();
    }
  } catch {
    // Not all platforms support directory fsync.
  }
}

const loginAttempts = new Map();
const qrAttempts = new Map();

function qrAllowed(ip) {
  const now = Date.now();
  const entry = qrAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    qrAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 60) return false;
  entry.count += 1;
  return true;
}

function loginAllowed(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 0, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  return entry.count < 8;
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

// Throttle for public voter endpoints: generous for real rooms, but stops
// scripted ballot-stuffing and broadcast-DoS loops. Keyed by IP + playerId.
const voteAttempts = new Map();
const VOTE_LIMIT = 60;
const VOTE_WINDOW_MS = 60 * 1000;

function voteAllowed(ip, playerId) {
  const now = Date.now();
  if (voteAttempts.size > 5000) {
    for (const [key, entry] of voteAttempts) {
      if (now > entry.resetAt) voteAttempts.delete(key);
      if (voteAttempts.size <= 4000) break;
    }
    while (voteAttempts.size > 8000) {
      const oldest = voteAttempts.keys().next();
      if (oldest.done) break;
      voteAttempts.delete(oldest.value);
    }
  }
  const key = `${ip}|${playerId || "anonymous"}`;
  const entry = voteAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    voteAttempts.set(key, { count: 1, resetAt: now + VOTE_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= VOTE_LIMIT;
}

function directPeerIsLoopback(req) {
  const peer = req.socket?.remoteAddress || "";
  return peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
}

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function requireHost(req, res, next) {
  if (!isHostAuthed(req)) {
    return res.status(401).json({ error: "Host access required.", code: "host_required" });
  }
  next();
}

function requireController(req, res, next) {
  if (!controllerAuthorized(req)) {
    return res.status(401).json({ error: "Controller access required.", code: "controller_required" });
  }
  next();
}

function logoPath(ext) {
  return path.join(DATA_DIR, `theme-logo.${ext}`);
}

function removeLogoFiles() {
  for (const ext of new Set(Object.values(THEME_LOGO_TYPES))) {
    try {
      fs.unlinkSync(logoPath(ext));
    } catch {
      // Nothing to remove.
    }
  }
}

function removeOtherLogoFiles(keepExt) {
  for (const ext of new Set(Object.values(THEME_LOGO_TYPES))) {
    if (ext === keepExt) continue;
    try {
      fs.unlinkSync(logoPath(ext));
    } catch {
      // Nothing to remove.
    }
  }
}

function sanitizeSvgBuffer(buffer) {
  const text = buffer.toString("utf8").trim();
  if (!/<svg[\s>]/i.test(text)) {
    throw new HttpError(400, "That SVG does not contain an SVG root.");
  }
  if (
    /<script\b|<foreignObject\b|<animate\b|<set\b|\son[a-z]+\s*=|onbegin|javascript:|<!ENTITY|<!DOCTYPE|href\s*=\s*["']\s*(?:https?:|\/\/|data:)/i.test(
      text,
    )
  ) {
    throw new HttpError(400, "That SVG contains something unsafe. Remove scripts, event handlers and external links.");
  }
  return Buffer.from(text, "utf8");
}

function identifyLogo(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new HttpError(400, "Choose a logo file.");
  }
  if (buffer.length > THEME_LOGO_MAX_BYTES) {
    throw new HttpError(413, "Keep the logo under 256 KB.");
  }

  if (mime === "image/png") {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!buffer.subarray(0, 8).equals(signature)) throw new HttpError(400, "That PNG is not valid.");
    return { ext: "png", type: mime, buffer };
  }
  if (mime === "image/jpeg") {
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new HttpError(400, "That JPEG is not valid.");
    }
    return { ext: "jpg", type: mime, buffer };
  }
  if (mime === "image/webp") {
    if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WEBP") {
      throw new HttpError(400, "That WebP is not valid.");
    }
    return { ext: "webp", type: mime, buffer };
  }
  if (mime === "image/svg+xml") {
    return { ext: "svg", type: mime, buffer: sanitizeSvgBuffer(buffer) };
  }
  throw new HttpError(415, "Use a PNG, JPEG, WebP or SVG logo.");
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", TRUST_PROXY.length === 1 ? TRUST_PROXY[0] : TRUST_PROXY);

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self'",
      "script-src 'self'",
      "font-src 'self'",
      "connect-src 'self' ws: wss:",
      "worker-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), display-capture=(), geolocation=()");
  next();
});

app.use(express.json({ limit: "256kb" }));

// Every JSON response that carries live state also carries the revision that
// produced it. Clients already pass `rev` into their stale-state guards; this
// keeps action responses from bypassing them.
app.use((req, res, next) => {
  const sendJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === "object" && body.state && body.rev === undefined) {
      body = { rev: getStateRev(), ...body };
    }
    return sendJson(body);
  };
  next();
});

app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    etag: true,
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-store");
      }
    },
  }),
);

app.use(
  "/vendor/pdfjs",
  express.static(path.join(ROOT, "node_modules", "pdfjs-dist", "build"), {
    index: false,
    maxAge: "1h",
  }),
);

app.get("/api/host/me", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    configured: Boolean(authRecord),
    authed: Boolean(authRecord) && isHostAuthed(req),
  });
});

app.post("/api/host/setup", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (authRecord) {
    return res.status(409).json({
      error: "The host password is already set.",
      code: "already_configured",
    });
  }
  if (setupInFlight) {
    return res.status(409).json({ error: "Setup is already in progress. Try again." });
  }

  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!loginAllowed(ip)) {
    return res.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." });
  }

  if (!setupCodeMatches(req.body?.setupCode)) {
    recordLoginFailure(ip);
    return res.status(401).json({ error: "That setup code is not right. Check the terminal." });
  }

  const setupPassword = typeof req.body?.password === "string" ? req.body.password.trim() : "";
  const passwordIssue = validPassword(setupPassword);
  if (passwordIssue) {
    return res.status(400).json({ error: passwordIssue });
  }

  setupInFlight = true;
  try {
    const record = await createAuthRecord(setupPassword);
    await saveAuthRecord(record);
    authRecord = record;
    setupCode = null;
    loginAttempts.delete(ip);
    setHostCookie(req, res);
    console.log("Host password configured successfully.");
    res.status(201).json({ ok: true });
  } catch (error) {
    next(error);
  } finally {
    setupInFlight = false;
  }
});

app.post("/api/host/login", async (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (!authRecord) {
    return res.status(409).json({
      error: "Set up a host password first.",
      code: "setup_required",
    });
  }

  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!loginAllowed(ip)) {
    return res.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." });
  }

  try {
    const rawPassword = typeof req.body?.password === "string" ? req.body.password : "";
    const password = rawPassword.trim();
    const valid = await verifyPassword(password);
    if (!valid) {
      recordLoginFailure(ip);
      return res.status(401).json({ error: "That password is not right." });
    }
    loginAttempts.delete(ip);
    setHostCookie(req, res);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

function closeHostSockets() {
  for (const client of wss.clients) {
    if (client.role !== "host") continue;
    try {
      client.close(4401, "Host signed out");
    } catch {
      // Ignore already-closed sockets.
    }
  }
}

app.post("/api/host/logout", requireHost, async (req, res, next) => {
  try {
    await revokeHostSessions();
    clearHostCookie(req, res);
    closeHostSockets();
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get("/api/host/state", requireHost, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    rev: getStateRev(),
    state: publicState({ includeCounts: true, includeSlides: true }),
    presentationToken: state.presentation?.controllerToken || null,
  });
});

app.get("/api/host/palettes", requireHost, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ palettes: palettes.list });
});

app.post("/api/host/palettes", requireHost, (req, res, next) => {
  try {
    const name = cleanString(req.body?.name, 32);
    if (!name) throw new HttpError(400, "Give the palette a name.");
    if (palettes.list.some((palette) => palette.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, "A palette with that name already exists.");
    }
    const colors = {};
    for (const key of COLOR_KEYS) {
      const value = normalizeHex(req.body?.colors?.[key]);
      if (!value) throw new HttpError(400, "The palette needs all five colours.");
      colors[key] = value;
    }
    const palette = {
      id: `custom-${crypto.randomUUID()}`,
      name,
      colors,
      createdAt: Date.now(),
    };
    palettes.list = [...palettes.list, palette].slice(-30);
    persistCustomPalettes();
    res.status(201).json({ ok: true, palette });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/host/palettes/:id", requireHost, (req, res) => {
  const id = String(req.params.id || "");
  const next = palettes.list.filter((palette) => palette.id !== id);
  if (next.length === palettes.list.length) {
    return res.status(404).json({ error: "That palette was not found." });
  }
  palettes.list = next;
  persistCustomPalettes();
  res.json({ ok: true });
});

app.post("/api/host/profile", requireHost, (req, res, next) => {
  try {
    const profile = normalizeProfile(req.body);
    if (!profile) {
      throw new HttpError(400, "Choose a name between 2 and 24 characters.");
    }
    state.hostProfile = normalizeHostProfile(profile);
    scheduleSave();
    broadcastState();
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, hostProfile: state.hostProfile, rev: getStateRev() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/theme", requireHost, (req, res, next) => {
  try {
    const nextTheme = normalizeTheme({
      ...(req.body?.theme && typeof req.body.theme === "object" ? req.body.theme : {}),
      logo: state.theme?.logo || null,
    });
    state.theme = nextTheme;
    scheduleSave();
    broadcastState();
    res.json({ ok: true, theme: nextTheme, state: publicState() });
  } catch (error) {
    next(error);
  }
});

app.post(
  "/api/host/theme/logo",
  requireHost,
  express.raw({ type: () => true, limit: "300kb" }),
  (req, res, next) => {
    try {
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      const logo = identifyLogo(req.body, mime);
      const target = logoPath(logo.ext);
      const temp = `${target}.tmp`;
      fs.writeFileSync(temp, logo.buffer, { mode: 0o600 });
      try {
        fs.chmodSync(temp, 0o600);
      } catch {
        // Some filesystems do not support chmod.
      }
      fsyncFileSync(temp);
      fs.renameSync(temp, target);
      removeOtherLogoFiles(logo.ext);
      fsyncDirectorySync(DATA_DIR);
      state.theme = normalizeTheme({
        ...state.theme,
        logo: { version: Date.now(), type: logo.type },
      });
      scheduleSave();
      broadcastState();
      res.json({ ok: true, theme: state.theme, state: publicState() });
    } catch (error) {
      next(error);
    }
  },
);

app.delete("/api/host/theme/logo", requireHost, (req, res) => {
  removeLogoFiles();
  state.theme = normalizeTheme({ ...state.theme, logo: null });
  scheduleSave();
  broadcastState();
  res.json({ ok: true, theme: state.theme, state: publicState() });
});

registerRoutes(app, {
  state,
  isHostAuthed,
  requireHost,
  requireController,
  controllerAuthorized,
  publicState,
  getStateRev,
  qrAllowed,
  logoPath,
  presentationSlidePath,
  richHtmlPath,
  createPresentation,
  addPresentationSlide,
  convertOfficePresentation,
  importRichPresentation,
  ensureRichBridge,
  syncRichPresentation,
  deletePresentationSlide,
  startPresentation,
  controlPresentation,
  discardPresentationDeck,
  openRound,
  revealRound,
  startSurvey,
  startSession,
  advanceSession,
  startPresentationInteraction,
  endPresentationInteraction,
  endRoomSession,
  endSession,
  resetRound,
  closeSurvey,
  submitSurveyAnswer,
  voteAllowed,
  clientIp,
  armTieBreakTimer,
  scheduleSave,
  broadcastState,
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "Not found." });
  }
  res.status(404).type("text").send("Not found");
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  let status = error instanceof HttpError ? error.status : 500;
  if (!(error instanceof HttpError) && Number(error?.status) >= 400 && Number(error?.status) < 500) {
    status = Number(error.status);
  }
  if (status >= 500) console.error(error);
  const message = status >= 500 && !error?.expose ? "Something went wrong." : error.message || "Bad request.";
  const body = { error: message };
  if (error instanceof HttpError && error.code) body.code = error.code;
  else if (!(error instanceof HttpError) && typeof error?.code === "string" && error.code) {
    body.code = error.code;
  }
  res.status(status).json(body);
});

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function statePayloadFor(client) {
  const isHost = client.role === "host";
  return {
    type: "state",
    rev: getStateRev(),
    state: isHost
      ? publicState({ includeCounts: true, includeSlides: true })
      : publicState({ includeSlides: false }),
    you: isHost ? null : personalState(state.round, client.playerId, state.survey, state.profiles),
  };
}

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

setBroadcastSender(() => {
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    try {
      sendJson(client, statePayloadFor(client));
    } catch {
      try {
        client.terminate();
      } catch {
        // Already closed.
      }
    }
  }
});

function allowedWebSocketOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const forwarded = directPeerIsLoopback(req) ? req.headers["x-forwarded-host"] : "";
    const host = forwarded || req.headers.host;
    if (host && originUrl.host === host) return true;
    if (PUBLIC_URL && originUrl.origin === new URL(PUBLIC_URL).origin) return true;
    return false;
  } catch {
    return false;
  }
}

server.on("upgrade", (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url || "/", "http://localhost");
  } catch {
    socket.destroy();
    return;
  }
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }

  if (!allowedWebSocketOrigin(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const requestedRole = url.searchParams.get("role");
  const role = requestedRole === "host" ? "host" : "player";
  if (role === "host" && !isHostAuthed(req)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const rawPlayerId = url.searchParams.get("playerId") || "";
  const playerId = /^[a-zA-Z0-9_-]{16,64}$/.test(rawPlayerId) ? rawPlayerId : "";

  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.role = role;
    ws.playerId = playerId;
    ws.isAlive = true;
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws) => {
  sendJson(ws, statePayloadFor(ws));

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("error", () => {
    // The close handler cleans up; avoid noisy crashes from flaky venue Wi-Fi.
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      ws.terminate();
    }
  }
  const now = Date.now();
  for (const [key, entry] of loginAttempts) {
    if (now > entry.resetAt) loginAttempts.delete(key);
  }
  for (const [key, entry] of qrAttempts) {
    if (now > entry.resetAt) qrAttempts.delete(key);
  }
  for (const [key, entry] of voteAttempts) {
    if (now > entry.resetAt) voteAttempts.delete(key);
  }
}, 30_000);

initAuth();
loadCustomPalettes();
loadState();
prunePresentationFiles();
armRevealTimer();
armTieBreakTimer();
armSurveyTimer();

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error("");
    console.error(`Port ${PORT} is already in use. Stop the other process or set PORT in .env.`);
  } else {
    console.error("Server error:", error.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST_BIND, () => {
  const audience = JOIN_URL;
  const line = "─".repeat(58);
  console.log("");
  console.log("  ROOM CHECK");
  console.log("  " + line);
  console.log("  Audience     " + audience);
  console.log("  Interactions   http://localhost:" + PORT + "/interactions");
  console.log("  Projector    http://localhost:" + PORT + "/present");
  console.log("  Share card   http://localhost:" + PORT + "/share");
  console.log("  Host auth    " + (authRecord ? "Password protected" : "First-run setup needed"));
  console.log("  Mode         " + (IS_PUBLIC ? "Public link" : "Same Wi-Fi / LAN"));
  console.log("  " + line);
  if (authRecord) {
    console.log("  Open the host console and keep this process running.");
  } else {
    console.log("  FIRST-RUN SETUP CODE: " + setupCode);
    console.log("  Open the host console and create your password.");
  }
  console.log("");
});

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(heartbeat);
  clearInteractionTimers();
  cancelScheduledSave();
  stopBroadcast();
  persistStateSync();
  for (const ws of wss.clients) {
    try {
      ws.close(1001, "Server shutting down");
    } catch {
      // Ignore already-closed sockets.
    }
  }
  server.close(() => process.exit(code));
  setTimeout(() => process.exit(code), 1500).unref();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function fatal(error, label) {
  console.error(label, error);
  try {
    persistStateSync();
  } catch {
    // Best effort before exit.
  }
  shutdown(1);
}

process.on("unhandledRejection", (error) => {
  fatal(error, "Unhandled rejection:");
});

process.on("uncaughtException", (error) => {
  fatal(error, "Uncaught exception:");
});
