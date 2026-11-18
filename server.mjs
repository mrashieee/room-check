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
import { COLOR_KEYS, DEFAULT_THEME, normalizeHex, normalizeTheme } from "./public/theme-config.js";
import { describeInteraction, roomPhase } from "./state-machines.mjs";
import {
  DATA_DIR,
  HOST_BIND,
  IS_PUBLIC,
  JOIN_URL,
  LIMITS,
  OPTION_COLORS,
  PORT,
  PRESENTATION_DIR,
  PRESENTATION_MAX_SLIDES,
  PRESENTATION_RETENTION_DAYS,
  PRESENTATION_SLIDE_MAX_BYTES,
  PUBLIC_DIR,
  PUBLIC_URL,
  ROOT,
  SESSION_MAX_AGE_SEC,
  SETUP_CODE_ALPHABET,
  SCRYPT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  STATE_FILE,
  AUTH_FILE,
  SESSION_SECRET_FILE,
  PALETTES_FILE,
  THEME_LOGO_MAX_BYTES,
  THEME_LOGO_TYPES,
  TRUST_PROXY,
} from "./server/config.mjs";
import {
  allOptions,
  buildResults,
  cleanString,
  createRound,
  normalizeQuestion,
  normalizeStoredCustomOptions,
  normalizeStoredPresentation,
  normalizeStoredSession,
  normalizeStoredSurvey,
  personalState,
  presentationSlidePath,
  publicPresentation,
  publicSurvey,
  publicTieBreak,
  resolveCustomOption,
  voteCount,
} from "./server/domain.mjs";
import { HttpError } from "./server/errors.mjs";
import { registerRoutes } from "./server/routes.mjs";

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

/** @type {{round: null | {id:string,title:string,question:string,options:{id:string,label:string,color:string}[],durationSec:number,status:"open"|"revealed",startedAt:number,endsAt:number|null,revealedAt:number|null,revealReason:string|null,votes:Record<string,{optionId:string,at:number}>}}} */
let state = {
  round: null,
  survey: null,
  session: null,
  presentation: null,
  sessionClosedAt: null,
  theme: normalizeTheme(DEFAULT_THEME),
};
let customPalettes = [];
let revealTimer = null;
let tieBreakTimer = null;
let surveyTimer = null;
let saveTimer = null;
let broadcastTimer = null;
let saveChain = Promise.resolve();
let shuttingDown = false;

function clearInteractionTimers() {
  if (revealTimer) {
    clearTimeout(revealTimer);
    revealTimer = null;
  }
  if (tieBreakTimer) {
    clearTimeout(tieBreakTimer);
    tieBreakTimer = null;
  }
  if (surveyTimer) {
    clearTimeout(surveyTimer);
    surveyTimer = null;
  }
}

/** @deprecated Legacy multi-question poll sequence; the host UI uses surveys. */
function publicSession() {
  const session = state.session;
  if (!session) return null;
  return {
    id: session.id,
    title: session.title,
    index: session.index + 1,
    total: session.questions.length,
    startedAt: session.startedAt,
  };
}

function publicState({ includeCounts = false, includeSlides = false, slideToken = "" } = {}) {
  if (state.survey) {
    const survey = state.survey;
    return {
      now: Date.now(),
      round: null,
      session: null,
      survey: publicSurvey(survey, { includeCounts }),
      presentation: publicPresentation(state.presentation, { includeSlides, slideToken }),
      theme: state.theme,
      phase: roomPhase(state),
      interaction: describeInteraction(state),
      closed: survey.status === "closed",
      closedAt: survey.closedAt || null,
    };
  }

  const round = state.round;
  const session = publicSession();
  if (!round) {
    return {
      now: Date.now(),
      round: null,
      session,
      survey: null,
      presentation: publicPresentation(state.presentation, { includeSlides, slideToken }),
      theme: state.theme,
      phase: roomPhase(state),
      interaction: describeInteraction(state),
      closed: Boolean(state.sessionClosedAt),
      closedAt: state.sessionClosedAt || null,
    };
  }

  if (round.mode === "hands") {
    return {
      now: Date.now(),
      session,
      survey: null,
      presentation: publicPresentation(state.presentation, { includeSlides, slideToken }),
      theme: state.theme,
      phase: roomPhase(state),
      interaction: describeInteraction(state),
      closed: false,
      closedAt: null,
      round: {
        id: round.id,
        mode: "hands",
        title: round.title,
        question: round.question,
        status: round.status,
        startedAt: round.startedAt,
        closedAt: round.closedAt || null,
        raisedCount: Object.keys(round.hands || {}).length,
      },
    };
  }

  const result = round.status === "revealed" ? buildResults(round) : null;

  return {
    now: Date.now(),
    session,
    survey: null,
    presentation: publicPresentation(state.presentation, { includeSlides, slideToken }),
    theme: state.theme,
    phase: roomPhase(state),
    interaction: describeInteraction(state),
    closed: false,
    closedAt: null,
    round: {
      id: round.id,
      mode: "poll",
      title: round.title,
      question: round.question,
      allowCustom: round.allowCustom !== false,
      options: round.options.map(({ id, label, color }) => ({ id, label, color })),
      ...(includeCounts
        ? {
            customOptions: (round.customOptions || []).map(({ id, label }) => ({ id, label })),
          }
        : {}),
      status: round.status,
      durationSec: round.durationSec,
      spinOnTie: Boolean(round.spinOnTie),
      startedAt: round.startedAt,
      endsAt: round.endsAt,
      totalVotes: voteCount(round),
      revealedAt: round.revealedAt,
      revealReason: round.revealReason,
      tieBreak: round.status === "revealed" ? publicTieBreak(round, result) : null,
      results: result,
    },
  };
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function statePayloadFor(client) {
  const isHost = client.role === "host";
  return {
    type: "state",
    rev: stateRev,
    state: isHost
      ? publicState({ includeCounts: true, includeSlides: true })
      : publicState({ includeSlides: false }),
    you: isHost ? null : personalState(state.round, client.playerId, state.survey),
  };
}

let stateRev = Date.now();

function broadcastState() {
  stateRev += 1;
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      try {
        client.send(JSON.stringify(statePayloadFor(client)));
      } catch {
        try {
          client.terminate();
        } catch {
          // Already closed.
        }
      }
    }
  }, 30);
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistState();
  }, 80);
}

function persistState() {
  const snapshot = JSON.stringify(
    {
      version: 1,
      savedAt: Date.now(),
      round: state.round,
      survey: state.survey,
      presentation: state.presentation,
      session: state.session,
      sessionClosedAt: state.sessionClosedAt || null,
      theme: state.theme,
    },
    null,
    2,
  );
  saveChain = saveChain
    .then(async () => {
      const temp = STATE_FILE + ".tmp";
      await fs.promises.writeFile(temp, snapshot, { encoding: "utf8", mode: 0o600 });
      try {
        await fs.promises.chmod(temp, 0o600);
      } catch {
        // Some filesystems do not support chmod.
      }
      const fd = await fs.promises.open(temp, "r");
      try {
        await fd.sync();
      } finally {
        await fd.close();
      }
      await fs.promises.rename(temp, STATE_FILE);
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
    })
    .catch((error) => {
      console.error("Could not save poll state:", error.message);
    });
  return saveChain;
}

function persistStateSync() {
  try {
    const temp = STATE_FILE + ".tmp";
    fs.writeFileSync(
      temp,
      JSON.stringify(
        {
          version: 1,
          savedAt: Date.now(),
          round: state.round,
          survey: state.survey,
          presentation: state.presentation,
          session: state.session,
          sessionClosedAt: state.sessionClosedAt || null,
          theme: state.theme,
        },
        null,
        2,
      ),
      { encoding: "utf8", mode: 0o600 },
    );
    try {
      fs.chmodSync(temp, 0o600);
    } catch {
      // Some filesystems do not support chmod.
    }
    try {
      const fd = fs.openSync(temp, "r");
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // Best effort; the rename still applies.
    }
    fs.renameSync(temp, STATE_FILE);
    try {
      const dirFd = fs.openSync(DATA_DIR, "r");
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // Not all platforms support directory fsync.
    }
  } catch (error) {
    console.error("Could not save poll state:", error.message);
  }
}

function fsyncFileSync(target) {
  try {
    const fd = fs.openSync(target, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Best effort; the rename still applies.
  }
}

function fsyncDirectorySync(directory) {
  try {
    const fd = fs.openSync(directory, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Not all platforms support directory fsync.
  }
}

function normalizeCustomPalette(raw) {
  const name = cleanString(raw?.name, 32);
  if (!name) return null;
  const colors = {};
  for (const key of COLOR_KEYS) {
    const value = normalizeHex(raw?.colors?.[key]);
    if (!value) return null;
    colors[key] = value;
  }
  const id = /^custom-[a-zA-Z0-9-]{1,60}$/.test(raw?.id) ? raw.id : `custom-${crypto.randomUUID()}`;
  return {
    id,
    name,
    colors,
    createdAt: Number(raw?.createdAt) || Date.now(),
  };
}

function loadCustomPalettes() {
  if (!fs.existsSync(PALETTES_FILE)) return;
  try {
    fs.chmodSync(PALETTES_FILE, 0o600);
  } catch {
    // Some filesystems do not support chmod.
  }
  try {
    const raw = JSON.parse(fs.readFileSync(PALETTES_FILE, "utf8"));
    const list = Array.isArray(raw) ? raw : raw?.palettes;
    if (!Array.isArray(list)) return;
    const seen = new Set();
    customPalettes = list
      .map((entry) => normalizeCustomPalette(entry))
      .filter((entry) => entry && !seen.has(entry.id) && seen.add(entry.id))
      .slice(-30);
  } catch (error) {
    console.error("Could not read saved palettes:", error.message);
  }
}

function persistCustomPalettes() {
  try {
    const temp = PALETTES_FILE + ".tmp";
    fs.writeFileSync(
      temp,
      JSON.stringify({ version: 1, palettes: customPalettes }, null, 2),
      { encoding: "utf8", mode: 0o600 },
    );
    try {
      fs.chmodSync(temp, 0o600);
    } catch {
      // Some filesystems do not support chmod.
    }
    fsyncFileSync(temp);
    fs.renameSync(temp, PALETTES_FILE);
    fsyncDirectorySync(DATA_DIR);
  } catch (error) {
    console.error("Could not save custom palettes:", error.message);
  }
}

function loadState() {
  if (!fs.existsSync(STATE_FILE)) return;
  try {
    fs.chmodSync(STATE_FILE, 0o600);
  } catch {
    // Some filesystems do not support chmod.
  }
  let rawText;
  try {
    rawText = fs.readFileSync(STATE_FILE, "utf8");
  } catch (error) {
    console.error("Could not read state file:", error.message);
    return;
  }
  let raw;
  try {
    raw = JSON.parse(rawText);
  } catch {
    const backup = `${STATE_FILE}.corrupt-${Date.now()}`;
    try {
      fs.copyFileSync(STATE_FILE, backup);
      console.error(`State file was corrupt. Backed up to ${backup} and starting fresh.`);
    } catch (error) {
      console.error("State file was corrupt and could not be backed up:", error.message);
    }
    return;
  }
  const hadData = Boolean(raw?.round || raw?.survey || raw?.presentation);
  try {
    state.session = null;
    state.sessionClosedAt = Number(raw?.sessionClosedAt) || null;
    state.theme = normalizeTheme(raw?.theme);
    if (state.theme.logo) {
      const logoPath = path.join(DATA_DIR, `theme-logo.${THEME_LOGO_TYPES[state.theme.logo.type] || "bin"}`);
      if (!fs.existsSync(logoPath)) state.theme.logo = null;
    }

    state.presentation = normalizeStoredPresentation(raw?.presentation);

    const survey = normalizeStoredSurvey(raw?.survey);
    if (survey) {
      if (
        survey.status === "open" &&
        survey.endsAt &&
        survey.endsAt <= Date.now()
      ) {
        survey.status = "closed";
        survey.closedAt = Date.now();
        survey.revealReason = "timer";
        if (state.presentation?.status === "live") {
          state.presentation.activeView = "slides";
        }
      }
      state.round = null;
      state.session = null;
      state.survey = survey;
      state.sessionClosedAt = survey.closedAt || null;
      return;
    }
    state.survey = null;

    const round = raw?.round;
    if (!round || typeof round !== "object") return;
    state.sessionClosedAt = null;
    if (typeof round.id !== "string" || typeof round.question !== "string") return;

    if (round.mode === "hands") {
      if (round.status !== "open" && round.status !== "closed") return;
      const cleanHands = {};
      for (const [playerId, hand] of Object.entries(round.hands || {})) {
        if (/^[a-zA-Z0-9_-]{16,64}$/.test(playerId) && hand && typeof hand === "object") {
          cleanHands[playerId] = {
            raisedAt: Number(hand.raisedAt) || Date.now(),
          };
        }
      }
      state.session = null;
      state.round = {
        id: round.id,
        mode: "hands",
        title: cleanString(round.title, LIMITS.title) || "Room Check",
        question: normalizeQuestion(round.question),
        status: round.status,
        startedAt: Number(round.startedAt) || Date.now(),
        closedAt: Number(round.closedAt) || null,
        options: [],
        durationSec: 0,
        endsAt: null,
        revealedAt: null,
        revealReason: null,
        tieBreak: null,
        votes: {},
        hands: cleanHands,
      };
      return;
    }

    if (!Array.isArray(round.options) || round.options.length < LIMITS.minOptions) return;
    if (round.status !== "open" && round.status !== "revealed") return;

    const cleanHostOptions = round.options.map((option, index) => ({
      id: option.id,
      label: cleanString(option.label, LIMITS.option),
      color: option.color || OPTION_COLORS[index % OPTION_COLORS.length],
    }));
    const cleanCustomOptions = normalizeStoredCustomOptions(round.customOptions, cleanHostOptions);
    const validOptions = new Set([
      ...cleanHostOptions.map((option) => option.id),
      ...cleanCustomOptions.map((option) => option.id),
    ]);
    const cleanVotes = {};
    for (const [playerId, vote] of Object.entries(round.votes || {})) {
      if (
        /^[a-zA-Z0-9_-]{16,64}$/.test(playerId) &&
        vote &&
        typeof vote === "object" &&
        validOptions.has(vote.optionId)
      ) {
        cleanVotes[playerId] = {
          optionId: vote.optionId,
          at: Number(vote.at) || Date.now(),
        };
      }
    }

    let cleanTieBreak = null;
    if (round.status === "revealed" && round.tieBreak && typeof round.tieBreak === "object") {
      const pool = Array.isArray(round.tieBreak.pool)
        ? round.tieBreak.pool.filter((optionId) => validOptions.has(optionId))
        : [];
      const winnerOptionId =
        typeof round.tieBreak.winnerOptionId === "string" &&
        validOptions.has(round.tieBreak.winnerOptionId)
          ? round.tieBreak.winnerOptionId
          : null;
      if (
        (round.tieBreak.status === "spinning" || round.tieBreak.status === "done") &&
        pool.length >= 2 &&
        winnerOptionId
      ) {
        cleanTieBreak = {
          status: round.tieBreak.status,
          pool,
          winnerOptionId,
          startedAt: Number(round.tieBreak.startedAt) || Date.now(),
          endsAt: Number(round.tieBreak.endsAt) || Date.now(),
          completedAt: Number(round.tieBreak.completedAt) || null,
        };
      }
    }

    state.round = {
      ...round,
      mode: "poll",
      title: cleanString(round.title, LIMITS.title) || "Room Check",
      question: normalizeQuestion(round.question),
      options: cleanHostOptions,
      customOptions: cleanCustomOptions,
      allowCustom: round.allowCustom !== false,
      votes: cleanVotes,
      spinOnTie: Boolean(round.spinOnTie),
      durationSec: Number(round.durationSec) || 0,
      endsAt: Number(round.endsAt) || null,
      startedAt: Number(round.startedAt) || Date.now(),
      revealedAt: Number(round.revealedAt) || null,
      revealReason: round.revealReason || null,
      tieBreak: round.status === "open" ? null : cleanTieBreak,
    };
    state.session = normalizeStoredSession(raw?.session, state.round);

    if (state.round.status === "open" && state.round.endsAt && state.round.endsAt <= Date.now()) {
      state.round.status = "revealed";
      state.round.revealedAt = Date.now();
      state.round.revealReason = "timer";
      persistState();
    }

    if (
      state.round.tieBreak?.status === "spinning" &&
      state.round.tieBreak.endsAt <= Date.now()
    ) {
      state.round.tieBreak.status = "done";
      state.round.tieBreak.completedAt = Date.now();
      persistState();
    }
  } catch (error) {
    console.error("Could not restore the last poll:", error.message);
  } finally {
    if (hadData && !state.round && !state.survey && !state.presentation) {
      try {
        const backup = `${STATE_FILE}.invalid-${Date.now()}`;
        fs.copyFileSync(STATE_FILE, backup);
        console.error(`State file had no usable session data. Backed up to ${backup}.`);
      } catch (error) {
        console.error("Could not back up the invalid state file:", error.message);
      }
    }
  }
}

function armRevealTimer() {
  if (revealTimer) {
    clearTimeout(revealTimer);
    revealTimer = null;
  }
  const round = state.round;
  if (!round || round.mode === "hands" || round.status !== "open" || !round.endsAt) return;
  const remaining = Math.max(0, round.endsAt - Date.now());
  revealTimer = setTimeout(() => {
    revealTimer = null;
    revealRound("timer");
  }, remaining);
}

function armTieBreakTimer() {
  if (tieBreakTimer) {
    clearTimeout(tieBreakTimer);
    tieBreakTimer = null;
  }
  const tieBreak = state.round?.tieBreak;
  if (!tieBreak || tieBreak.status !== "spinning") return;
  const remaining = Math.max(0, tieBreak.endsAt - Date.now());
  tieBreakTimer = setTimeout(() => {
    tieBreakTimer = null;
    completeTieBreak();
  }, remaining);
}

function completeTieBreak() {
  const tieBreak = state.round?.tieBreak;
  if (!tieBreak || tieBreak.status !== "spinning") return;
  tieBreak.status = "done";
  tieBreak.completedAt = Date.now();
  if (tieBreakTimer) {
    clearTimeout(tieBreakTimer);
    tieBreakTimer = null;
  }
  scheduleSave();
  broadcastState();
}

function revealRound(reason) {
  const round = state.round;
  if (!round || round.mode === "hands" || round.status !== "open") return false;
  round.status = "revealed";
  round.revealedAt = Date.now();
  round.revealReason = reason;
  if (revealTimer) {
    clearTimeout(revealTimer);
    revealTimer = null;
  }
  scheduleSave();
  broadcastState();
  return true;
}

function openRound(details) {
  if (state.round?.status === "open") {
    throw new HttpError(409, "A round is already open. Finish it before starting another.", "round_active");
  }
  if (state.survey?.status === "open") {
    throw new HttpError(409, "Finish the current survey first.", "survey_active");
  }
  clearInteractionTimers();
  state.survey = null;
  state.session = null;
  state.sessionClosedAt = null;
  state.round = createRound(details);
  if (state.presentation?.status === "live") {
    state.presentation.activeView = details.mode === "hands" ? "hands" : "poll";
  }
  armRevealTimer();
  scheduleSave();
  broadcastState();
  return state.round;
}

/** @deprecated Legacy multi-question poll sequence; the host UI uses surveys. */
function startSession(details) {
  if (state.round?.status === "open") {
    throw new HttpError(409, "A round is already open. Finish it before starting another.", "round_active");
  }
  if (state.survey?.status === "open") {
    throw new HttpError(409, "Finish the current survey first.", "survey_active");
  }
  clearInteractionTimers();
  const startedAt = Date.now();
  state.survey = null;
  state.sessionClosedAt = null;
  state.session = {
    id: crypto.randomUUID(),
    title: details.title,
    questions: details.questions,
    index: 0,
    startedAt,
  };
  state.round = createRound(details.questions[0]);
  if (state.presentation?.status === "live") {
    state.presentation.activeView = "poll";
  }
  armRevealTimer();
  scheduleSave();
  broadcastState();
  return state.round;
}

function armSurveyTimer() {
  if (surveyTimer) {
    clearTimeout(surveyTimer);
    surveyTimer = null;
  }
  const survey = state.survey;
  if (!survey || survey.status !== "open" || !survey.endsAt) return;
  const remaining = Math.max(0, survey.endsAt - Date.now());
  surveyTimer = setTimeout(() => {
    surveyTimer = null;
    closeSurvey("timer");
  }, remaining);
}

function startSurvey(details) {
  if (state.round?.status === "open") {
    throw new HttpError(409, "A round is already open. Finish it before starting another.", "round_active");
  }
  if (state.survey?.status === "open") {
    throw new HttpError(409, "Finish the current survey first.", "survey_active");
  }
  clearInteractionTimers();

  const startedAt = Date.now();
  state.round = null;
  state.session = null;
  state.sessionClosedAt = null;
  state.survey = {
    id: crypto.randomUUID(),
    title: details.title,
    questions: details.questions,
    responses: {},
    status: "open",
    durationSec: details.durationSec,
    startedAt,
    endsAt: details.durationSec > 0 ? startedAt + details.durationSec * 1000 : null,
    closedAt: null,
    revealReason: null,
  };
  if (state.presentation?.status === "live") {
    state.presentation.activeView = "survey";
  }
  armSurveyTimer();
  scheduleSave();
  broadcastState();
  return state.survey;
}

function closeSurvey(reason = "host") {
  const survey = state.survey;
  if (!survey || survey.status !== "open") return false;
  survey.status = "closed";
  survey.closedAt = Date.now();
  survey.revealReason = reason;
  state.sessionClosedAt = survey.closedAt;
  if (state.presentation?.status === "live") {
    state.presentation.activeView = "slides";
  }
  if (surveyTimer) {
    clearTimeout(surveyTimer);
    surveyTimer = null;
  }
  scheduleSave();
  broadcastState();
  return true;
}

function submitSurveyAnswer(playerId, questionId, optionId, customLabel = "") {
  const survey = state.survey;
  if (!survey || survey.status !== "open") {
    throw new HttpError(409, "The survey is closed.", "survey_closed");
  }
  if (survey.endsAt && Date.now() >= survey.endsAt) {
    closeSurvey("timer");
    throw new HttpError(409, "Time is up. The survey is closed.");
  }

  if (!Object.prototype.hasOwnProperty.call(survey.responses, playerId)) {
    if (Object.keys(survey.responses).length >= LIMITS.maxSurveyRespondents) {
      throw new HttpError(429, "The survey is full. The host can close and start a new one.");
    }
  }

  const question = survey.questions.find((entry) => entry.id === questionId);
  if (!question) throw new HttpError(400, "That question is not part of this survey.");
  if (customLabel.trim()) {
    if (question.allowCustom === false) {
      throw new HttpError(403, "Write-in answers are turned off for this question.");
    }
    optionId = resolveCustomOption(question, playerId, customLabel).id;
  } else if (!allOptions(question).some((option) => option.id === optionId)) {
    throw new HttpError(400, "Pick one of the answers on screen.");
  }

  const existing = survey.responses[playerId] || { answers: {}, updatedAt: null };
  existing.answers = { ...(existing.answers || {}), [questionId]: optionId };
  existing.updatedAt = Date.now();
  survey.responses[playerId] = existing;
  scheduleSave();
  broadcastState();
  return survey;
}

/** @deprecated Legacy multi-question poll sequence; the host UI uses surveys. */
function advanceSession() {
  const session = state.session;
  if (!session) {
    throw new HttpError(409, "There is no multi-question session active.");
  }
  if (!state.round || state.round.status !== "revealed") {
    throw new HttpError(409, "Reveal the current question before moving on.");
  }
  if (state.round.tieBreak && state.round.tieBreak.status !== "done") {
    throw new HttpError(409, "Finish the tie-breaker before moving on.");
  }
  if (session.index + 1 >= session.questions.length) {
    throw new HttpError(409, "This is the last question in the session.");
  }

  clearInteractionTimers();
  session.index += 1;
  state.round = createRound(session.questions[session.index]);
  armRevealTimer();
  scheduleSave();
  broadcastState();
  return state.round;
}

function presentationDirFor(presentationId) {
  return path.join(PRESENTATION_DIR, presentationId);
}

function removePresentationFiles(presentationId) {
  if (!presentationId) return;
  try {
    fs.rmSync(presentationDirFor(presentationId), { recursive: true, force: true });
  } catch {
    // Files may already be gone.
  }
}

function createPresentation(title) {
  if (state.presentation?.status === "live") {
    throw new HttpError(409, "Finish the live presentation before creating another.");
  }
  if (state.presentation) removePresentationFiles(state.presentation.id);
  state.presentation = {
    id: crypto.randomUUID(),
    title: cleanString(title, LIMITS.title) || "Presentation",
    status: "ready",
    activeView: "slides",
    fitMode: "width",
    scroll: 0,
    slides: [],
    currentIndex: 0,
    controllerToken: crypto.randomBytes(24).toString("base64url"),
    createdAt: Date.now(),
    startedAt: null,
    closedAt: null,
  };
  scheduleSave();
  broadcastState();
  return state.presentation;
}

function identifyPresentationSlide(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new HttpError(400, "Choose a slide image.");
  }
  if (buffer.length > PRESENTATION_SLIDE_MAX_BYTES) {
    throw new HttpError(413, "Keep each slide under 25 MB.");
  }
  if (mime === "image/png") {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!buffer.subarray(0, 8).equals(signature)) throw new HttpError(400, "That PNG is not valid.");
    return "png";
  }
  if (mime === "image/jpeg") {
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new HttpError(400, "That JPEG is not valid.");
    }
    return "jpg";
  }
  if (mime === "image/webp") {
    if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WEBP") {
      throw new HttpError(400, "That WebP is not valid.");
    }
    return "webp";
  }
  throw new HttpError(415, "Use PNG, JPEG or WebP slide images.");
}

function addPresentationSlide(buffer, mime, name) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(409, "Create a presentation first.");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before changing the deck.");
  }
  if (presentation.status === "closed") {
    presentation.status = "ready";
    presentation.closedAt = null;
    presentation.activeView = "slides";
  }
  if (presentation.slides.length >= PRESENTATION_MAX_SLIDES) {
    throw new HttpError(409, `Keep the presentation to ${PRESENTATION_MAX_SLIDES} slides or fewer.`);
  }
  const ext = identifyPresentationSlide(buffer, mime);
  const slide = {
    id: crypto.randomUUID(),
    name: cleanString(name, 80) || `Slide ${presentation.slides.length + 1}`,
    type: mime,
    ext,
    rotation: 0,
  };
  const dir = presentationDirFor(presentation.id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // A mounted volume may manage permissions.
  }
  const file = presentationSlidePath(presentation.id, slide.id, ext);
  fs.writeFileSync(file, buffer, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Some filesystems do not support chmod.
  }
  presentation.slides.push(slide);
  scheduleSave();
  broadcastState();
  return presentation;
}

function deletePresentationSlide(slideId) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before changing the deck.");
  }
  if (presentation.status === "closed") {
    presentation.status = "ready";
    presentation.closedAt = null;
    presentation.activeView = "slides";
  }
  const index = presentation.slides.findIndex((slide) => slide.id === slideId);
  if (index === -1) throw new HttpError(404, "Slide not found.");
  const [slide] = presentation.slides.splice(index, 1);
  try {
    fs.unlinkSync(presentationSlidePath(presentation.id, slide.id, slide.ext));
  } catch {
    // Already gone.
  }
  presentation.currentIndex = Math.min(
    presentation.currentIndex,
    Math.max(0, presentation.slides.length - 1),
  );
  scheduleSave();
  broadcastState();
  return presentation;
}

function startPresentation() {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(409, "Create a presentation first.");
  if (presentation.status === "live") {
    if (state.sessionClosedAt) {
      state.sessionClosedAt = null;
      scheduleSave();
      broadcastState();
    }
    return presentation;
  }
  if (state.round?.status === "open") {
    throw new HttpError(409, "End the current interaction before starting the deck.", "round_active");
  }
  if (state.survey?.status === "open") {
    throw new HttpError(409, "End the current survey before starting the deck.", "survey_active");
  }
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  presentation.status = "live";
  presentation.activeView = "slides";
  presentation.currentIndex = 0;
  presentation.scroll = 0;
  presentation.startedAt = Date.now();
  presentation.closedAt = null;
  state.sessionClosedAt = null;
  scheduleSave();
  broadcastState();
  return presentation;
}

function controlPresentation(action, index, fitMode, scroll) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  if (presentation.status !== "live") throw new HttpError(409, "The presentation is not live.", "presentation_not_live");
  if (action === "close") {
    presentation.status = "closed";
    presentation.closedAt = Date.now();
    clearInteractionTimers();
    state.round = null;
    state.survey = null;
    state.session = null;
    state.sessionClosedAt = Date.now();
    presentation.activeView = "slides";
  } else if (action === "slides") {
    clearInteractionTimers();
    state.round = null;
    state.survey = null;
    state.session = null;
    state.sessionClosedAt = null;
    presentation.activeView = "slides";
  } else if (action === "fit") {
    if (fitMode !== "width" && fitMode !== "page") {
      throw new HttpError(400, "Choose fit width or fit page.");
    }
    presentation.fitMode = fitMode;
    if (fitMode === "page") presentation.scroll = 0;
  } else if (action === "scroll") {
    const value = Number(scroll);
    if (!Number.isFinite(value)) throw new HttpError(400, "Choose a valid scroll position.");
    if (Number.isInteger(Number(index)) && Number(index) !== presentation.currentIndex) {
      return presentation;
    }
    presentation.scroll = Math.min(1, Math.max(0, value));
  } else if (action === "rotate") {
    const slide = presentation.slides[presentation.currentIndex];
    if (!slide) throw new HttpError(409, "There is no current slide to rotate.");
    slide.rotation = ((Number(slide.rotation) || 0) + 90) % 360;
    presentation.scroll = 0;
  } else if (action === "next") {
    const last = Math.max(0, presentation.slides.length - 1);
    presentation.currentIndex = Math.min(
      last,
      Math.max(0, (Number(presentation.currentIndex) || 0) + 1),
    );
    presentation.scroll = 0;
  } else if (action === "prev") {
    presentation.currentIndex = Math.max(
      0,
      (Number(presentation.currentIndex) || 0) - 1,
    );
    presentation.scroll = 0;
  } else if (action === "goto") {
    const next = Number(index);
    if (!Number.isInteger(next) || next < 0 || next >= presentation.slides.length) {
      throw new HttpError(400, "That slide does not exist.");
    }
    presentation.currentIndex = next;
    presentation.scroll = 0;
  } else {
    throw new HttpError(400, "Unknown presentation action.");
  }
  scheduleSave();
  broadcastState();
  return presentation;
}

function prunePresentationFiles() {
  if (!fs.existsSync(PRESENTATION_DIR)) return;
  const cutoff = Date.now() - PRESENTATION_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const activeId = state.presentation?.id || null;
  for (const entry of fs.readdirSync(PRESENTATION_DIR)) {
    if (entry === activeId) continue;
    const target = path.join(PRESENTATION_DIR, entry);
    try {
      if (fs.statSync(target).mtimeMs < cutoff) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    } catch {
      // A damaged or already-removed directory is fine to skip.
    }
  }
}

function discardPresentationDeck() {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before discarding the deck.");
  }
  removePresentationFiles(presentation.id);
  presentation.slides = [];
  presentation.currentIndex = 0;
  presentation.scroll = 0;
  presentation.status = "ready";
  presentation.activeView = "slides";
  presentation.startedAt = null;
  presentation.closedAt = null;
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  state.sessionClosedAt = null;
  scheduleSave();
  broadcastState();
  return presentation;
}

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

function startPresentationInteraction(mode, details) {
  const presentation = state.presentation;
  if (!presentation || presentation.status !== "live") {
    throw new HttpError(409, "Start the presentation first.", "presentation_not_live");
  }
  if (state.round?.status === "open") {
    throw new HttpError(409, "Finish the current interaction first.", "round_active");
  }
  if (state.survey?.status === "open") {
    throw new HttpError(409, "Finish the current survey first.", "survey_active");
  }
  clearInteractionTimers();
  state.session = null;
  state.survey = null;
  state.sessionClosedAt = null;
  state.round = createRound(details);
  presentation.activeView = mode === "hands" ? "hands" : "poll";
  armRevealTimer();
  scheduleSave();
  broadcastState();
  return state.round;
}

function endPresentationInteraction() {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  clearInteractionTimers();
  if (state.survey?.status === "open") {
    closeSurvey("host");
  }
  state.round = null;
  // A closed survey keeps its results on /join; an open one was just closed.
  // Only an interaction that was already discarded is removed here.
  if (state.survey && state.survey.status !== "closed") state.survey = null;
  state.session = null;
  if (presentation.status === "live") state.sessionClosedAt = null;
  presentation.activeView = "slides";
  scheduleSave();
  broadcastState();
  return presentation;
}

function resetRound() {
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  state.sessionClosedAt = null;
  if (state.presentation?.status === "live") state.presentation.activeView = "slides";
  scheduleSave();
  broadcastState();
}

function endRoomSession() {
  // End the audience room regardless of what is open. An open survey is
  // closed first so its timer cannot fire after the room is gone.
  if (state.survey?.status === "open") closeSurvey("host");
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  if (state.presentation?.status === "live") state.presentation.activeView = "slides";
  state.sessionClosedAt = Date.now();
  scheduleSave();
  broadcastState();
}

function endSession() {
  // Backward-compatible "finish survey" behavior: an open survey closes and
  // keeps its results on /join. Explicit End session uses endRoomSession().
  if (state.survey?.status === "open") {
    closeSurvey("host");
    return;
  }
  endRoomSession();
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
      body = { rev: stateRev, ...body };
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
    rev: stateRev,
    state: publicState({ includeCounts: true, includeSlides: true }),
    presentationToken: state.presentation?.controllerToken || null,
  });
});

app.get("/api/host/palettes", requireHost, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ palettes: customPalettes });
});

app.post("/api/host/palettes", requireHost, (req, res, next) => {
  try {
    const name = cleanString(req.body?.name, 32);
    if (!name) throw new HttpError(400, "Give the palette a name.");
    if (customPalettes.some((palette) => palette.name.toLowerCase() === name.toLowerCase())) {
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
    customPalettes = [...customPalettes, palette].slice(-30);
    persistCustomPalettes();
    res.status(201).json({ ok: true, palette });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/host/palettes/:id", requireHost, (req, res) => {
  const id = String(req.params.id || "");
  const next = customPalettes.filter((palette) => palette.id !== id);
  if (next.length === customPalettes.length) {
    return res.status(404).json({ error: "That palette was not found." });
  }
  customPalettes = next;
  persistCustomPalettes();
  res.json({ ok: true });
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
  getStateRev: () => stateRev,
  qrAllowed,
  logoPath,
  presentationSlidePath,
  createPresentation,
  addPresentationSlide,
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
  const message = status >= 500 ? "Something went wrong." : error.message || "Bad request.";
  const body = { error: message };
  if (error instanceof HttpError && error.code) body.code = error.code;
  else if (!(error instanceof HttpError) && typeof error?.code === "string" && error.code) {
    body.code = error.code;
  }
  res.status(status).json(body);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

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
  if (revealTimer) clearTimeout(revealTimer);
  if (tieBreakTimer) clearTimeout(tieBreakTimer);
  if (surveyTimer) clearTimeout(surveyTimer);
  if (saveTimer) clearTimeout(saveTimer);
  if (broadcastTimer) clearTimeout(broadcastTimer);
  Promise.resolve(saveChain)
    .catch(() => {})
    .finally(() => {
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
    });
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
