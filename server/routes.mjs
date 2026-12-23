/*
 * Room Check — HTTP routes
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import QRCode from "qrcode";
import { JOIN_URL, IS_PUBLIC, LIMITS, PRESENTATION_MAX_SLIDES, PUBLIC_DIR, THEME_LOGO_TYPES, TIEBREAK_MS } from "./config.mjs";
import {
  allOptions,
  buildResults,
  cleanString,
  personalState,
  publicPresentation,
  resolveCustomOption,
  validateRoundInput,
  validateSessionInput,
  validateSurveyInput,
} from "./domain.mjs";
import { HttpError } from "./errors.mjs";
import { getUpdateStatus } from "./update.mjs";
import { normalizeProfile } from "../public/profile-config.js";
import { roomPhase } from "../state-machines.mjs";

export function registerRoutes(app, deps) {
  const {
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
  } = deps;

app.get("/", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!isHostAuthed(req)) return res.redirect(302, "/interactions?next=/");
  res.sendFile(path.join(PUBLIC_DIR, "landing.html"));
});

app.get("/present", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(PUBLIC_DIR, "present.html"));
});

app.get("/controller", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(PUBLIC_DIR, "controller.html"));
});

app.get("/share", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(PUBLIC_DIR, "share.html"));
});

app.get("/thanks", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(PUBLIC_DIR, "thanks.html"));
});

app.get("/thanks-host", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(PUBLIC_DIR, "thanks-host.html"));
});

app.get("/join", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(PUBLIC_DIR, "player.html"));
});

app.get("/host", (req, res) => {
  const query = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
  res.redirect(302, `/interactions${query}`);
});

app.get("/interactions", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.sendFile(path.join(PUBLIC_DIR, "interactions.html"));
});

app.get("/updates", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(PUBLIC_DIR, "updates.html"));
});

app.get("/how-to", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(PUBLIC_DIR, "how-to.html"));
});

app.get("/healthz", (req, res) => {
  res.json({
    ok: true,
    phase: roomPhase(state),
    presentation: state.presentation?.status || "none",
    round: state.round?.status || "idle",
    rev: getStateRev(),
  });
});

app.get("/api/config", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    joinUrl: JOIN_URL,
    publicUrl: IS_PUBLIC,
    title: "Room Check",
    maxSlides: PRESENTATION_MAX_SLIDES,
    limits: LIMITS,
  });
});

app.get("/api/state", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const playerId = typeof req.query.playerId === "string" ? req.query.playerId : "";
  const validPlayer = /^[a-zA-Z0-9_-]{16,64}$/.test(playerId) ? playerId : "";
  res.json({
    rev: getStateRev(),
    state: publicState(),
    you: personalState(state.round, validPlayer, state.survey, state.profiles),
  });
});

app.post("/api/profile", (req, res, next) => {
  try {
    const playerId = typeof req.body?.playerId === "string" ? req.body.playerId : "";
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId)) {
      throw new HttpError(400, "This browser could not be identified. Reload and try again.");
    }
    const profile = normalizeProfile(req.body);
    if (!profile) {
      throw new HttpError(400, "Choose a name between 2 and 24 characters.");
    }
    if (!state.profiles[playerId] && Object.keys(state.profiles).length >= 5000) {
      throw new HttpError(429, "This room has reached its profile limit. Ask the host to clear old profiles.");
    }
    state.profiles[playerId] = profile;
    scheduleSave();
    broadcastState();
    res.json({
      ok: true,
      profile,
      rev: getStateRev(),
      state: publicState(),
      you: personalState(state.round, playerId, state.survey, state.profiles),
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/profile", (req, res, next) => {
  try {
    const playerId = typeof req.body?.playerId === "string" ? req.body.playerId : "";
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId)) {
      throw new HttpError(400, "This browser could not be identified. Reload and try again.");
    }
    delete state.profiles[playerId];
    scheduleSave();
    broadcastState();
    res.json({
      ok: true,
      rev: getStateRev(),
      state: publicState(),
      you: personalState(state.round, playerId, state.survey, state.profiles),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/update", async (req, res, next) => {
  try {
    const update = await getUpdateStatus({ force: req.query.force === "1" });
    res.setHeader("Cache-Control", "no-store");
    res.json({ update });
  } catch (error) {
    next(error);
  }
});

app.get("/api/theme", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ theme: state.theme });
});

app.get("/api/theme/logo", (req, res) => {
  const logo = state.theme?.logo;
  if (!logo) return res.status(404).end();
  const ext = THEME_LOGO_TYPES[logo.type];
  if (!ext) return res.status(404).end();
  try {
    const buffer = fs.readFileSync(logoPath(ext));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", logo.type);
    if (logo.type === "image/svg+xml") {
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox;");
    }
    res.send(buffer);
  } catch {
    res.status(404).end();
  }
});

app.get("/api/qr", async (req, res, next) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (!qrAllowed(ip)) {
      throw new HttpError(429, "Too many QR requests. Wait a minute and try again.");
    }
    const data = typeof req.query.data === "string" ? req.query.data.trim() : "";
    if (!data || data.length > 500 || !/^https?:\/\//i.test(data)) {
      throw new HttpError(400, "A valid http or https link is required for the QR code.");
    }
    if (!isHostAuthed(req)) {
      let allowed = false;
      try {
        const target = new URL(data);
        const join = new URL(JOIN_URL);
        allowed =
          (target.origin === join.origin && target.pathname === join.pathname) ||
          (target.origin === "https://github.com" &&
            target.pathname.replace(/\/+$/, "") === "/mrashieee/room-check");
      } catch {
        allowed = false;
      }
      if (!allowed) {
        throw new HttpError(403, "That link is not part of this room.");
      }
    }
    const svg = await QRCode.toString(data, {
      type: "svg",
      errorCorrectionLevel: "M",
      margin: 1,
      color: {
        dark: "#101210",
        light: "#ffffff",
      },
    });
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    res.send(svg);
  } catch (error) {
    next(error);
  }
});

app.get("/api/controller/state", requireController, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const slideToken = String(req.headers["x-controller-token"] || req.query?.token || "");
  res.json({
    rev: getStateRev(),
    state: publicState({ includeSlides: true, slideToken }),
  });
});

app.get("/api/presentation/rich/:id", requireController, (req, res) => {
  const presentation = state.presentation;
  if (!presentation || presentation.id !== req.params.id || presentation.kind !== "rich") {
    return res.status(404).end();
  }
  const file = richHtmlPath(presentation.id);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.removeHeader("X-Frame-Options");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  let html = fs.readFileSync(file, "utf8");
  const upgraded = ensureRichBridge(html);
  if (upgraded !== html) {
    html = upgraded;
    try {
      fs.writeFileSync(file, html, { mode: 0o600 });
    } catch {
      // Serving the upgraded HTML still works even if the file is read-only.
    }
  }
  res.send(html);
});

app.post("/api/presentation/rich/sync", requireController, (req, res, next) => {
  try {
    const presentation = syncRichPresentation(
      req.body?.index,
      req.body?.step,
      req.body?.steps,
      req.body?.actions,
      req.body?.notes,
    );
    const slideToken = String(req.headers["x-controller-token"] || req.query?.token || "");
    res.json({
      rev: getStateRev(),
      presentation: publicPresentation(presentation, { slideToken }),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/presentation/slide/:id", requireController, (req, res) => {
  const presentation = state.presentation;
  if (!presentation) return res.status(404).end();
  const slide = presentation.slides.find((entry) => entry.id === req.params.id);
  if (!slide) return res.status(404).end();
  const file = presentationSlidePath(presentation.id, slide.id, slide.ext);
  if (!fs.existsSync(file)) {
    console.error("Presentation slide missing", {
      presentationId: presentation.id,
      slideId: slide.id,
      ext: slide.ext,
      file,
    });
    return res.status(404).end();
  }
  try {
    res.setHeader("Cache-Control", "private, max-age=300");
    res.type(slide.type || "image/png");
    res.sendFile(file, (error) => {
      if (error && !res.headersSent) {
        console.error("Could not read presentation slide", {
          file,
          message: error.message,
        });
        res.status(404).end();
      }
    });
  } catch (error) {
    console.error("Could not read presentation slide", {
      file,
      message: error.message,
    });
    res.status(404).end();
  }
});

app.get("/api/host/presentation/state", requireHost, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    presentation: publicPresentation(state.presentation),
    token: state.presentation?.controllerToken || null,
  });
});

app.post("/api/host/presentation/reopen", requireHost, (req, res, next) => {
  try {
    const presentation = state.presentation;
    if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
    if (presentation.status === "live") {
      throw new HttpError(409, "End the live presentation before editing the deck.");
    }
    presentation.status = "ready";
    presentation.closedAt = null;
    presentation.activeView = "slides";
    scheduleSave();
    broadcastState();
    res.json({
      presentation: publicPresentation(presentation),
      token: presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/presentation/title", requireHost, (req, res, next) => {
  try {
    if (!state.presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
    state.presentation.title = cleanString(req.body?.title, LIMITS.title) || "Presentation";
    scheduleSave();
    broadcastState();
    res.json({
      presentation: publicPresentation(state.presentation),
      token: state.presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/presentation/create", requireHost, (req, res, next) => {
  try {
    const presentation = createPresentation(req.body?.title);
    res.status(201).json({
      presentation: publicPresentation(presentation),
      token: presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post(
  "/api/host/presentation/import-rich",
  requireHost,
  express.raw({ type: () => true, limit: "100mb" }),
  (req, res, next) => {
    try {
      let name = "";
      try {
        name = decodeURIComponent(String(req.headers["x-file-name"] || ""));
      } catch {
        name = String(req.headers["x-file-name"] || "");
      }
      const presentation = importRichPresentation(req.body, name);
      res.status(201).json({
        presentation: publicPresentation(presentation),
        token: presentation.controllerToken,
      });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  "/api/host/presentation/import-office",
  requireHost,
  express.raw({ type: () => true, limit: "100mb" }),
  async (req, res, next) => {
    try {
      let name = "";
      try {
        name = decodeURIComponent(String(req.headers["x-file-name"] || ""));
      } catch {
        name = String(req.headers["x-file-name"] || "");
      }
      const pdf = await convertOfficePresentation(req.body, name);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Length", String(pdf.length));
      res.setHeader("X-Roomcheck-Import", "office-pdf");
      res.send(pdf);
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  "/api/host/presentation/slides",
  requireHost,
  express.raw({
    type: ["image/png", "image/jpeg", "image/webp"],
    limit: "25mb",
  }),
  (req, res, next) => {
    try {
      let name = "";
      try {
        name = decodeURIComponent(String(req.headers["x-slide-name"] || ""));
      } catch {
        name = String(req.headers["x-slide-name"] || "");
      }
      const presentation = addPresentationSlide(req.body, req.headers["content-type"], name);
      res.status(201).json({
        presentation: publicPresentation(presentation),
        token: presentation.controllerToken,
      });
    } catch (error) {
      next(error);
    }
  },
);

app.delete("/api/host/presentation/slides/:id", requireHost, (req, res, next) => {
  try {
    const presentation = deletePresentationSlide(req.params.id);
    res.json({
      presentation: publicPresentation(presentation),
      token: presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/presentation/start", requireHost, (req, res, next) => {
  try {
    const presentation = startPresentation();
    res.json({
      presentation: publicPresentation(presentation),
      token: presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/presentation/token", requireHost, (req, res, next) => {
  try {
    if (!state.presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
    state.presentation.controllerToken = crypto.randomBytes(24).toString("base64url");
    scheduleSave();
    broadcastState();
    res.json({
      presentation: publicPresentation(state.presentation),
      token: state.presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/presentation/close", requireHost, (req, res, next) => {
  try {
    if (!state.presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
    if (state.presentation.status === "live") controlPresentation("close");
    res.json({
      presentation: publicPresentation(state.presentation),
      token: state.presentation?.controllerToken || null,
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/host/presentation", requireHost, (req, res, next) => {
  try {
    const presentation = discardPresentationDeck();
    res.json({
      ok: true,
      presentation: publicPresentation(presentation),
      token: presentation.controllerToken,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/presentation/interaction", requireController, (req, res, next) => {
  try {
    const mode = req.body?.mode === "hands" ? "hands" : "poll";
    const details = validateRoundInput({
      mode,
      title: req.body?.title,
      question: req.body?.question,
      options: req.body?.options,
      durationSec: req.body?.durationSec,
      spinOnTie: req.body?.spinOnTie,
      allowCustom: req.body?.allowCustom,
    });
    const round = startPresentationInteraction(mode, details);
    res.json({ ok: true, roundId: round.id, state: publicState() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/presentation/interaction/reveal", requireController, (req, res) => {
  const revealed = revealRound("host");
  if (!revealed) {
    return res.status(409).json({ error: "There is no open poll to reveal.", code: "no_open_round" });
  }
  res.json({ ok: true, state: publicState() });
});

app.post("/api/presentation/interaction/tiebreak", requireController, (req, res, next) => {
  try {
    const round = state.round;
    if (!round || round.status !== "revealed" || round.mode !== "poll") {
      throw new HttpError(409, "Reveal the poll before spinning the wheel.");
    }
    if (!round.spinOnTie) {
      throw new HttpError(409, "The tie-breaker wheel is not enabled for this poll.");
    }
    const results = buildResults(round);
    if (results.winners.length < 2) {
      throw new HttpError(409, "This poll is not tied.");
    }
    if (round.tieBreak) {
      throw new HttpError(409, "The tie-breaker has already been used for this round.");
    }
    const winnerOptionId = results.winners[crypto.randomInt(results.winners.length)];
    const now = Date.now();
    round.tieBreak = {
      status: "spinning",
      pool: [...results.winners],
      winnerOptionId,
      startedAt: now,
      endsAt: now + TIEBREAK_MS,
      completedAt: null,
    };
    armTieBreakTimer();
    scheduleSave();
    broadcastState();
    res.json({
      ok: true,
      endsAt: round.tieBreak.endsAt,
      poolSize: round.tieBreak.pool.length,
      state: publicState(),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/presentation/interaction/close-hands", requireController, (req, res) => {
  const round = state.round;
  if (!round || round.mode !== "hands") {
    return res.status(409).json({ error: "There is no live-hands round open.", code: "no_hands_round" });
  }
  if (round.status === "open") {
    round.status = "closed";
    round.closedAt = Date.now();
    scheduleSave();
    broadcastState();
  }
  res.json({ ok: true, state: publicState() });
});

app.post("/api/presentation/interaction/end", requireController, (req, res, next) => {
  try {
    const presentation = endPresentationInteraction();
    res.json({ ok: true, presentation: publicPresentation(presentation), state: publicState() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/presentation/end", requireController, (req, res, next) => {
  try {
    if (!state.presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
    if (state.presentation.status === "live") controlPresentation("close");
    const slideToken = String(req.headers["x-controller-token"] || req.query?.token || "");
    res.json({
      ok: true,
      presentation: publicPresentation(state.presentation, { slideToken }),
      state: publicState(),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/presentation/control", requireController, (req, res, next) => {
  try {
    const presentation = controlPresentation(
      req.body?.action,
      req.body?.index,
      req.body?.fitMode,
      req.body?.scroll,
      req.body?.itemId,
      req.body?.mediaAction,
      req.body?.value,
    );
    const slideToken = String(req.headers["x-controller-token"] || req.query?.token || "");
    res.json({
      rev: getStateRev(),
      presentation: publicPresentation(presentation, { slideToken }),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/survey/start", requireHost, (req, res, next) => {
  try {
    const details = validateSurveyInput(req.body);
    const survey = startSurvey(details);
    res.json({ ok: true, surveyId: survey.id, state: publicState({ includeCounts: true }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/survey/answer", (req, res, next) => {
  try {
    const playerId = typeof req.body?.playerId === "string" ? req.body.playerId : "";
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId)) {
      throw new HttpError(400, "This browser could not be identified. Reload and try again.");
    }
    if (!voteAllowed(clientIp(req), playerId)) {
      throw new HttpError(429, "Too many requests. Slow down and try again.");
    }
    const questionId = typeof req.body?.questionId === "string" ? req.body.questionId : "";
    const optionId = typeof req.body?.optionId === "string" ? req.body.optionId : "";
    const customLabel = typeof req.body?.customLabel === "string" ? req.body.customLabel : "";
    const survey = submitSurveyAnswer(playerId, questionId, optionId, customLabel);
    res.json({
      ok: true,
      state: publicState(),
      you: personalState(null, playerId, survey, state.profiles),
    });
  } catch (error) {
    next(error);
  }
});

// @deprecated Legacy multi-question poll sequence; the host UI uses surveys.
app.post("/api/host/session/start", requireHost, (req, res, next) => {
  try {
    const details = validateSessionInput(req.body);
    const round = startSession(details);
    res.json({ ok: true, roundId: round.id, state: publicState({ includeCounts: true }) });
  } catch (error) {
    next(error);
  }
});

// @deprecated Legacy multi-question poll sequence; the host UI uses surveys.
app.post("/api/host/session/next", requireHost, (req, res, next) => {
  try {
    const round = advanceSession();
    res.json({ ok: true, roundId: round.id, state: publicState({ includeCounts: true }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/open", requireHost, (req, res, next) => {
  try {
    const details = validateRoundInput(req.body);
    const round = openRound(details);
    res.json({ ok: true, roundId: round.id, state: publicState({ includeCounts: true }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/reveal", requireHost, (req, res) => {
  const wasRevealed = state.round?.status === "revealed";
  const revealed = revealRound("host");
  if (!revealed && !wasRevealed) {
    return res.status(409).json({ error: "There is no open round to reveal.", code: "no_open_round" });
  }
  res.json({ ok: true, state: publicState({ includeCounts: true }) });
});

app.post("/api/host/tiebreak/spin", requireHost, (req, res, next) => {
  try {
    const round = state.round;
    if (!round || round.status !== "revealed" || round.mode !== "poll") {
      throw new HttpError(409, "Reveal the poll before spinning the wheel.");
    }
    if (!round.spinOnTie) {
      throw new HttpError(409, "The tie-breaker wheel is not enabled for this poll.");
    }

    const results = buildResults(round);
    if (results.winners.length < 2) {
      throw new HttpError(409, "This poll is not tied.");
    }
    if (round.tieBreak) {
      throw new HttpError(409, "The tie-breaker has already been used for this round.");
    }

    const winnerOptionId = results.winners[crypto.randomInt(results.winners.length)];
    const now = Date.now();
    round.tieBreak = {
      status: "spinning",
      pool: [...results.winners],
      winnerOptionId,
      startedAt: now,
      endsAt: now + TIEBREAK_MS,
      completedAt: null,
    };
    armTieBreakTimer();
    scheduleSave();
    broadcastState();

    res.json({
      ok: true,
      winnerOptionId,
      endsAt: round.tieBreak.endsAt,
      state: publicState({ includeCounts: true }),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/host/reset", requireHost, (req, res) => {
  resetRound();
  res.json({ ok: true, state: publicState({ includeCounts: true }) });
});

app.post("/api/host/end", requireHost, (req, res) => {
  endSession();
  res.json({ ok: true, state: publicState({ includeCounts: true }) });
});

app.post("/api/host/end-room", requireHost, (req, res) => {
  endRoomSession();
  res.json({ ok: true, state: publicState({ includeCounts: true }) });
});

app.post("/api/host/survey/close", requireHost, (req, res) => {
  if (!state.survey) {
    return res.status(409).json({ error: "There is no survey to close.", code: "no_survey" });
  }
  if (state.survey.status === "open") closeSurvey("host");
  res.json({ ok: true, state: publicState({ includeCounts: true }) });
});

app.post("/api/host/hands/close", requireHost, (req, res) => {
  const round = state.round;
  if (!round || round.mode !== "hands") {
    return res.status(409).json({ error: "There is no live-hands round open.", code: "no_hands_round" });
  }
  if (round.status === "open") {
    round.status = "closed";
    round.closedAt = Date.now();
    scheduleSave();
    broadcastState();
  }
  res.json({ ok: true, state: publicState({ includeCounts: true }) });
});

app.post("/api/hands", (req, res, next) => {
  try {
    const round = state.round;
    if (!round || round.mode !== "hands") {
      throw new HttpError(409, "There is no live-hands round open.", "no_hands_round");
    }
    if (round.status !== "open") {
      throw new HttpError(409, "The host has closed the hands.");
    }

    const playerId = typeof req.body?.playerId === "string" ? req.body.playerId : "";
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId)) {
      throw new HttpError(400, "This browser could not be identified. Reload and try again.");
    }
    if (!voteAllowed(clientIp(req), playerId)) {
      throw new HttpError(429, "Too many requests. Slow down and try again.");
    }

    const raised = req.body?.raised === true;
    if (
      raised &&
      !Object.prototype.hasOwnProperty.call(round.hands, playerId) &&
      Object.keys(round.hands).length >= LIMITS.maxSurveyRespondents
    ) {
      throw new HttpError(429, "Too many hands are up. The host can close and reopen the round.");
    }
    const currentlyRaised = Object.prototype.hasOwnProperty.call(round.hands, playerId);
    if (raised && !currentlyRaised) {
      round.hands[playerId] = { raisedAt: Date.now() };
      scheduleSave();
      broadcastState();
    } else if (!raised && currentlyRaised) {
      delete round.hands[playerId];
      scheduleSave();
      broadcastState();
    }

    res.json({
      ok: true,
      state: publicState(),
      you: personalState(round, playerId, null, state.profiles),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/vote", (req, res, next) => {
  try {
    const round = state.round;
    if (!round || round.status !== "open") {
      throw new HttpError(409, "Voting is closed.", "voting_closed");
    }
    if (round.mode !== "poll") {
      throw new HttpError(409, "This round does not use votes.");
    }
    if (round.endsAt && Date.now() >= round.endsAt) {
      revealRound("timer");
      throw new HttpError(409, "Time is up. The results are being revealed.");
    }

    const playerId = typeof req.body?.playerId === "string" ? req.body.playerId : "";
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId)) {
      throw new HttpError(400, "This browser could not be identified. Reload and try again.");
    }
    if (!voteAllowed(clientIp(req), playerId)) {
      throw new HttpError(429, "Too many requests. Slow down and try again.");
    }

    let optionId = typeof req.body?.optionId === "string" ? req.body.optionId : "";
    const customLabel = typeof req.body?.customLabel === "string" ? req.body.customLabel : "";
    if (customLabel.trim()) {
      if (round.allowCustom === false) {
        throw new HttpError(403, "Write-in answers are turned off for this poll.");
      }
      optionId = resolveCustomOption(round, playerId, customLabel).id;
    } else if (!allOptions(round).some((option) => option.id === optionId)) {
      throw new HttpError(400, "Pick one of the answers on screen.");
    }

    const updated = Object.prototype.hasOwnProperty.call(round.votes, playerId);
    if (!updated && Object.keys(round.votes).length >= LIMITS.maxSurveyRespondents) {
      throw new HttpError(429, "Too many votes have been cast. The host can reset and reopen the poll.");
    }
    round.votes[playerId] = { optionId, at: Date.now() };
    scheduleSave();
    broadcastState();
    res.json({
      ok: true,
      updated,
      state: publicState(),
      you: personalState(round, playerId, null, state.profiles),
    });
  } catch (error) {
    next(error);
  }
});

}
