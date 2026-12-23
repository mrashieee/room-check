/*
 * Room Check — server configuration
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * Environment parsing, paths and limits. Keep this module free of application
 * state so routes and domain helpers can share the same values.
 */

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const PUBLIC_DIR = path.join(ROOT, "public");
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, ".data");
export const STATE_FILE = path.join(DATA_DIR, "state.json");
export const AUTH_FILE = path.join(DATA_DIR, "auth.json");
export const SESSION_SECRET_FILE = path.join(DATA_DIR, "session-secret");
export const PALETTES_FILE = path.join(DATA_DIR, "palettes.json");
export const PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
export const CURRENT_VERSION = PACKAGE_JSON.version;
export const UPDATE_REPO = process.env.UPDATE_REPO || "mrashieee/room-check";
export const UPDATE_API_URL =
  process.env.UPDATE_API_URL ||
  `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const UPDATE_CHECK_ENABLED = process.env.UPDATE_CHECK !== "off";
export const UPDATE_CACHE_MS = 6 * 60 * 60 * 1000;
export const UPDATE_ERROR_CACHE_MS = 5 * 60 * 1000;
export const UPDATE_FORCE_COOLDOWN_MS = 60 * 1000;

export const PORT = Number(process.env.PORT || 3000);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error(`Invalid PORT "${process.env.PORT}". Use a number between 1 and 65535.`);
}
export const HOST_BIND = process.env.BIND_ADDRESS || "0.0.0.0";

export const TRUST_PROXY = (() => {
  const entries = String(process.env.TRUST_PROXY ?? "loopback")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const list = entries.length ? entries : ["loopback"];
  const presets = {
    loopback: ["127.0.0.1/8", "::1/128"],
    linklocal: ["169.254.0.0/16", "fe80::/10"],
    uniquelocal: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
  };
  const expanded = [];
  for (const entry of list) {
    const preset = presets[entry.toLowerCase()];
    if (preset) {
      expanded.push(...preset);
      continue;
    }
    const [address, prefix, ...rest] = entry.split("/");
    const family = net.isIP(address);
    if (rest.length || !family) {
      throw new Error(
        `Invalid TRUST_PROXY entry "${entry}". Use loopback, linklocal, uniquelocal, an IP address or a CIDR range.`,
      );
    }
    if (prefix !== undefined) {
      const bits = Number(prefix);
      const max = family === 6 ? 128 : 32;
      if (!Number.isInteger(bits) || bits < 0 || bits > max) {
        throw new Error(`Invalid TRUST_PROXY prefix in "${entry}".`);
      }
    }
    expanded.push(entry);
  }
  return expanded;
})();

export const SESSION_MAX_AGE_SEC = 60 * 60 * 12;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;
export const SCRYPT = {
  N: 32768,
  r: 8,
  p: 1,
  keylen: 64,
  maxmem: 64 * 1024 * 1024,
};
export const SETUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const TIEBREAK_MS = 9000;

export const PUBLIC_URL = (() => {
  const raw = String(process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("PUBLIC_URL must be a full http:// or https:// origin.");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(
      "PUBLIC_URL must be a full http:// or https:// origin with no path, query or credentials.",
    );
  }
  return parsed.origin;
})();

export const THEME_LOGO_MAX_BYTES = 256 * 1024;
export const THEME_LOGO_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
export const PRESENTATION_DIR = path.join(DATA_DIR, "presentation");
export const PRESENTATION_SLIDE_TYPES = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);
export const PRESENTATION_MAX_SLIDES = (() => {
  const raw = process.env.PRESENTATION_MAX_SLIDES;
  if (raw === undefined || raw === "") return 80;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 1000) {
    throw new Error(
      `Invalid PRESENTATION_MAX_SLIDES "${raw}". Use a whole number between 1 and 1000.`,
    );
  }
  return value;
})();
export const PRESENTATION_SLIDE_MAX_BYTES = 25 * 1024 * 1024;
export const PRESENTATION_OFFICE_MAX_BYTES = 100 * 1024 * 1024;
export const PRESENTATION_OFFICE_EXTENSIONS = new Set([
  ".ppt",
  ".pptx",
  ".pptm",
  ".pps",
  ".ppsx",
  ".pot",
  ".potx",
  ".odp",
]);
export const LIBREOFFICE_TIMEOUT_MS = 120_000;
export const PRESENTATION_RICH_MAX_HTML_BYTES = 150 * 1024 * 1024;
export const PRESENTATION_RETENTION_DAYS = (() => {
  const value = Number(process.env.PRESENTATION_RETENTION_DAYS || 7);
  return Number.isFinite(value) ? Math.max(1, value) : 7;
})();
export const LIMITS = {
  title: 52,
  question: 160,
  option: 52,
  minOptions: 2,
  maxOptions: 10,
  minDuration: 10,
  maxDuration: 600,
  maxSurveyDuration: 3600,
  maxQuestions: 20,
  maxCustomOptions: 100,
  maxSurveyRespondents: 5000,
};

export const OPTION_COLORS = ["lime", "coral", "blue", "pink", "violet", "sand", "mint", "ice", "peach", "rose"];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function findLanAddress() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  const virtualPattern = /^(docker|veth|br-|virbr|vmnet|tailscale|zt|tun|tap|wg|lo)/i;

  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) {
        candidates.push({
          ip: entry.address,
          virtual: virtualPattern.test(name),
        });
      }
    }
  }

  const physical = candidates.filter((entry) => !entry.virtual);
  const pool = physical.length ? physical : candidates;
  const address =
    pool.find((entry) => entry.ip.startsWith("192.168."))?.ip ||
    pool.find((entry) => entry.ip.startsWith("10."))?.ip ||
    pool.find((entry) => /^172\.(1[6-9]|2\d|3[01])\./.test(entry.ip))?.ip ||
    pool[0]?.ip;
  return address || null;
}

export const LAN_URL = "http://" + (findLanAddress() || "localhost") + ":" + PORT;
export const JOIN_URL = (PUBLIC_URL || LAN_URL).replace(/\/+$/, "") + "/join";
export const IS_PUBLIC = Boolean(PUBLIC_URL);
