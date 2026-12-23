/*
 * Room Check — persistence and palettes
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, LIMITS, OPTION_COLORS, PALETTES_FILE, STATE_FILE, THEME_LOGO_TYPES } from "./config.mjs";
import { normalizeTheme } from "../public/theme-config.js";
import { normalizeHostProfile, normalizeProfile } from "../public/profile-config.js";
import {
  cleanString,
  normalizeQuestion,
  normalizeStoredCustomOptions,
  normalizeStoredPresentation,
  normalizeStoredSession,
  normalizeStoredSurvey,
} from "./domain.mjs";
import { palettes, state } from "./runtime.mjs";

let saveTimer = null;
let saveChain = Promise.resolve();

export function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistState();
  }, 80);
}

export function persistState() {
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
      profiles: state.profiles,
      hostProfile: state.hostProfile,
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

export function persistStateSync() {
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
          profiles: state.profiles,
          hostProfile: state.hostProfile,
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

export function fsyncFileSync(target) {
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

export function fsyncDirectorySync(directory) {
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

export function normalizeCustomPalette(raw) {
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

export function loadCustomPalettes() {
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
    palettes.list = list
      .map((entry) => normalizeCustomPalette(entry))
      .filter((entry) => entry && !seen.has(entry.id) && seen.add(entry.id))
      .slice(-30);
  } catch (error) {
    console.error("Could not read saved palettes:", error.message);
  }
}

export function persistCustomPalettes() {
  try {
    const temp = PALETTES_FILE + ".tmp";
    fs.writeFileSync(
      temp,
      JSON.stringify({ version: 1, palettes: palettes.list }, null, 2),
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

export function loadState() {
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
    state.hostProfile = normalizeHostProfile(raw?.hostProfile);
    state.profiles = {};
    if (raw?.profiles && typeof raw.profiles === "object") {
      for (const [playerId, value] of Object.entries(raw.profiles)) {
        if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId)) continue;
        const profile = normalizeProfile(value);
        if (profile) state.profiles[playerId] = profile;
      }
    }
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


export function cancelScheduledSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
}
