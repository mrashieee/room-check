/*
 * Room Check — pure domain helpers
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * Validation, result projection and stored-state normalization. This module
 * must not touch live server state, timers, HTTP or WebSockets.
 */

import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {
  LIMITS,
  OPTION_COLORS,
  PRESENTATION_DIR,
  PRESENTATION_MAX_SLIDES,
  PRESENTATION_SLIDE_TYPES,
  UUID_RE,
} from "./config.mjs";
import { HttpError } from "./errors.mjs";

export function cleanString(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function normalizeQuestion(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, LIMITS.question);
}

export function validateRoundInput(body) {
  if (!body || typeof body !== "object") {
    throw new HttpError(400, "Invalid poll details.");
  }

  const mode = body.mode === "hands" ? "hands" : "poll";
  const title = cleanString(body.title, LIMITS.title) || "Room Check";
  const question = normalizeQuestion(body.question);
  if (!question) throw new HttpError(400, "Add a question for the room.");

  if (mode === "hands") {
    return {
      mode,
      title,
      question,
      options: [],
      durationSec: 0,
      spinOnTie: false,
    };
  }

  if (!Array.isArray(body.options)) throw new HttpError(400, "Add at least two answers.");

  const options = [];
  const seen = new Set();
  for (const raw of body.options) {
    const label = cleanString(raw, LIMITS.option);
    if (!label) continue;
    const key = label.toLocaleLowerCase();
    if (seen.has(key)) throw new HttpError(400, "Each answer needs to be different.");
    seen.add(key);
    options.push({
      id: "o" + (options.length + 1),
      label,
      color: OPTION_COLORS[options.length % OPTION_COLORS.length],
    });
  }

  if (options.length < LIMITS.minOptions) throw new HttpError(400, "Add at least two answers.");
  if (options.length > LIMITS.maxOptions) throw new HttpError(400, "Keep it to ten answers or fewer.");

  let durationSec;
  if (body.durationSec === undefined || body.durationSec === null || body.durationSec === "") {
    durationSec = 60;
  } else {
    durationSec = Number(body.durationSec);
    if (!Number.isFinite(durationSec)) {
      throw new HttpError(400, "The timer must be a number of seconds.");
    }
    durationSec = Math.round(durationSec);
  }
  if (durationSec !== 0 && (durationSec < LIMITS.minDuration || durationSec > LIMITS.maxDuration)) {
    throw new HttpError(400, "Choose a timer between 10 seconds and 10 minutes, or turn it off.");
  }
  if (body.spinOnTie !== undefined && typeof body.spinOnTie !== "boolean") {
    throw new HttpError(400, "The tie-breaker setting must be true or false.");
  }
  if (body.allowCustom !== undefined && typeof body.allowCustom !== "boolean") {
    throw new HttpError(400, "The write-in setting must be true or false.");
  }

  return {
    mode,
    title,
    question,
    options,
    durationSec,
    spinOnTie: body.spinOnTie !== false,
    allowCustom: body.allowCustom !== false,
  };
}

export function validateSessionInput(body) {
  if (!body || typeof body !== "object") {
    throw new HttpError(400, "Invalid session details.");
  }

  const title = cleanString(body.title, LIMITS.title) || "Room Check";
  const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  if (rawQuestions.length === 0) {
    throw new HttpError(400, "Add at least one question to the session.");
  }
  if (rawQuestions.length > LIMITS.maxQuestions) {
    throw new HttpError(400, `Keep the session to ${LIMITS.maxQuestions} questions or fewer.`);
  }

  const questions = rawQuestions.map((raw, index) => {
    try {
      return validateRoundInput({
        mode: "poll",
        title,
        question: raw?.question,
        options: raw?.options,
        durationSec: raw?.durationSec,
        spinOnTie: raw?.spinOnTie,
        allowCustom: raw?.allowCustom ?? body.allowCustom ?? true,
      });
    } catch (error) {
      throw new HttpError(
        error instanceof HttpError ? error.status : 400,
        `Question ${index + 1}: ${error?.message || "Check the question details."}`,
      );
    }
  });

  return { title, questions };
}

export function validateSurveyInput(body) {
  if (!body || typeof body !== "object") {
    throw new HttpError(400, "Invalid survey details.");
  }

  const title = cleanString(body.title, LIMITS.title) || "Room Check";
  const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  if (rawQuestions.length === 0) {
    throw new HttpError(400, "Add at least one question to the survey.");
  }
  if (rawQuestions.length > LIMITS.maxQuestions) {
    throw new HttpError(400, `Keep the survey to ${LIMITS.maxQuestions} questions or fewer.`);
  }

  const questions = rawQuestions.map((raw, index) => {
    try {
      const question = validateRoundInput({
        mode: "poll",
        title,
        question: raw?.question,
        options: raw?.options,
        durationSec: 0,
        spinOnTie: false,
        allowCustom: raw?.allowCustom ?? body.allowCustom ?? true,
      });
      return {
        id: crypto.randomUUID(),
        question: question.question,
        options: question.options,
        customOptions: [],
        allowCustom: question.allowCustom !== false,
      };
    } catch (error) {
      throw new HttpError(
        error instanceof HttpError ? error.status : 400,
        `Question ${index + 1}: ${error?.message || "Check the question details."}`,
      );
    }
  });

  let durationSec = Number(body.durationSec);
  if (!Number.isFinite(durationSec)) durationSec = 0;
  durationSec = Math.round(durationSec);
  if (
    durationSec !== 0 &&
    (durationSec < 60 || durationSec > LIMITS.maxSurveyDuration)
  ) {
    throw new HttpError(
      400,
      `Choose a survey timer between 1 and ${LIMITS.maxSurveyDuration / 60} minutes, or turn it off.`,
    );
  }

  return { title, questions, durationSec };
}

export function createRound(details) {
  const startedAt = Date.now();
  const base = {
    id: crypto.randomUUID(),
    mode: details.mode === "hands" ? "hands" : "poll",
    title: details.title,
    question: details.question,
    status: "open",
    startedAt,
    allowCustom: details.allowCustom !== false,
  };

  if (base.mode === "hands") {
    return {
      ...base,
      options: [],
      durationSec: 0,
      endsAt: null,
      revealedAt: null,
      revealReason: null,
      closedAt: null,
      tieBreak: null,
      votes: {},
      hands: {},
    };
  }

  return {
    ...base,
    options: details.options,
    customOptions: [],
    durationSec: details.durationSec,
    spinOnTie: Boolean(details.spinOnTie),
    endsAt: details.durationSec > 0 ? startedAt + details.durationSec * 1000 : null,
    revealedAt: null,
    revealReason: null,
    tieBreak: null,
    votes: {},
  };
}

export function capitalizeFirstLetter(value) {
  const text = String(value || "");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

export function normalizeOptionText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .sort()
    .join(" ");
}

export function levenshteinDistance(left, right) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost,
      );
    }
    previous = current;
  }
  return previous[right.length];
}

export function optionSignature(value) {
  const normalized = normalizeOptionText(value);
  const digits = (normalized.match(/\d+/g) || []).join(",");
  const singleLetters = normalized
    .split(" ")
    .filter((token) => token.length === 1)
    .sort()
    .join("");
  return `${digits}|${singleLetters}`;
}

export function similarOptionText(left, right) {
  const a = normalizeOptionText(left);
  const b = normalizeOptionText(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if (optionSignature(left) !== optionSignature(right)) return false;
  const maxLength = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < 3) return false;
  const allowed = maxLength <= 5 ? 1 : maxLength <= 10 ? 2 : 3;
  const distance = levenshteinDistance(a, b);
  return distance <= allowed && distance / maxLength <= 0.34;
}

export function findMatchingOption(label, options) {
  return (options || []).find((option) => similarOptionText(label, option.label)) || null;
}

export function resolveCustomOption(container, playerId, label) {
  const cleaned = capitalizeFirstLetter(cleanString(label, LIMITS.option));
  if (!cleaned) throw new HttpError(400, "Write an option first.");
  const customOptions = Array.isArray(container.customOptions) ? container.customOptions : [];
  if (customOptions.some((option) => option.createdBy === playerId)) {
    throw new HttpError(409, "You can only add one option.");
  }

  const hostMatch = findMatchingOption(cleaned, container.options);
  if (hostMatch) return hostMatch;
  const customMatch = findMatchingOption(cleaned, customOptions);
  if (customMatch) return customMatch;

  if (customOptions.length >= LIMITS.maxCustomOptions) {
    throw new HttpError(409, "The room has reached the custom option limit.");
  }

  const option = {
    id: `custom-${crypto.randomUUID()}`,
    label: cleaned,
    color: OPTION_COLORS[(container.options.length + customOptions.length) % OPTION_COLORS.length],
    createdBy: playerId,
    normalized: normalizeOptionText(cleaned),
  };
  customOptions.push(option);
  container.customOptions = customOptions;
  return option;
}

export function allOptions(container) {
  return [...(container.options || []), ...(container.customOptions || [])];
}

export function voteCount(round) {
  return Object.keys(round.votes || {}).length;
}

export function buildResults(round) {
  const total = voteCount(round);
  const customIds = new Set((round.customOptions || []).map((option) => option.id));
  const counts = allOptions(round)
    .map((option) => ({
      optionId: option.id,
      label: option.label,
      color: option.color,
      count: 0,
      custom: customIds.has(option.id),
    }))
    .filter((entry) => !entry.custom || (round.votes && Object.values(round.votes).some((vote) => vote.optionId === entry.optionId)));

  for (const vote of Object.values(round.votes || {})) {
    const target = counts.find((entry) => entry.optionId === vote.optionId);
    if (target) target.count += 1;
  }

  if (!total) {
    return {
      total: 0,
      winners: [],
      options: counts.map((entry) => ({ ...entry, percent: 0 })),
    };
  }

  const max = Math.max(...counts.map((entry) => entry.count));
  return {
    total,
    winners: counts.filter((entry) => entry.count === max).map((entry) => entry.optionId),
    options: withLargestRemainderPercents(counts),
  };
}

export function withLargestRemainderPercents(entries) {
  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  if (!total) return entries.map((entry) => ({ ...entry, percent: 0 }));
  const raw = entries.map((entry) => (entry.count / total) * 100);
  const floored = raw.map(Math.floor);
  let remainder = 100 - floored.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < order.length && remainder > 0; i += 1) {
    floored[order[i].index] += 1;
    remainder -= 1;
  }
  return entries.map((entry, index) => ({ ...entry, percent: floored[index] }));
}

export function publicTieBreak(round, result) {
  if (!round.spinOnTie || !result || result.total === 0 || result.winners.length < 2) return null;

  const tieBreak = round.tieBreak;
  if (!tieBreak) {
    return { status: "ready", winnerOptionId: null, endsAt: null };
  }
  return {
    status: tieBreak.status,
    winnerOptionId: tieBreak.status === "done" ? tieBreak.winnerOptionId : null,
    endsAt: tieBreak.endsAt || null,
  };
}

export function publicPresentation(presentation, { includeSlides = true, slideToken = "" } = {}) {
  if (!presentation) return null;
  const tokenQuery = slideToken ? `?token=${encodeURIComponent(slideToken)}` : "";
  const rich = presentation.kind === "rich" ? presentation.rich : null;
  const slideCount = rich ? rich.slideCount : presentation.slides.length;
  const richCommands = rich
    ? (Array.isArray(presentation.richCommands)
        ? presentation.richCommands
        : presentation.richCommand
          ? [presentation.richCommand]
          : []
      ).slice(-100).map((command) => ({ ...command }))
    : [];
  return {
    id: presentation.id,
    title: presentation.title,
    status: presentation.status,
    phase: presentation.status,
    kind: rich ? "rich" : "images",
    activeView: presentation.activeView || "slides",
    view: presentation.activeView || "slides",
    fitMode: presentation.fitMode === "page" ? "page" : "width",
    scroll: Number.isFinite(Number(presentation.scroll))
      ? Math.min(1, Math.max(0, Number(presentation.scroll)))
      : 0,
    currentIndex: Math.min(Math.max(Number(presentation.currentIndex) || 0, 0), Math.max(0, slideCount - 1)),
    slideCount,
    startedAt: presentation.startedAt || null,
    closedAt: presentation.closedAt || null,
    ...(includeSlides
      ? {
          rich: rich
            ? {
                slideCount: rich.slideCount,
                version: typeof rich.version === "string" && rich.version ? rich.version : "1",
                step: Number(presentation.richStep) || 0,
                steps: Number.isFinite(Number(presentation.richSteps)) ? Number(presentation.richSteps) : null,
                tick: Number(presentation.richTick) || 0,
                actions: Array.isArray(presentation.richActions)
                  ? presentation.richActions.map((item) => ({ ...item }))
                  : [],
                notes: typeof presentation.richNotes === "string" ? presentation.richNotes : "",
              }
            : null,
          richCommand: rich && presentation.richCommand ? { ...presentation.richCommand } : null,
          richCommands,
          slides: rich
            ? []
            : presentation.slides.map((slide) => ({
                id: slide.id,
                name: slide.name,
                src: `/api/presentation/slide/${slide.id}${tokenQuery}`,
                rotation: slide.rotation || 0,
              })),
        }
      : {}),
  };
}

export function surveyCounts(survey) {
  const questions = {};
  let totalRespondents = 0;
  for (const response of Object.values(survey.responses || {})) {
    let answeredAny = false;
    for (const question of survey.questions) {
      if (response?.answers?.[question.id]) {
        questions[question.id] = (questions[question.id] || 0) + 1;
        answeredAny = true;
      }
    }
    if (answeredAny) totalRespondents += 1;
  }
  return { totalRespondents, questions };
}

export function surveyResults(survey) {
  return survey.questions.map((question) => {
    const customIds = new Set((question.customOptions || []).map((option) => option.id));
    const options = allOptions(question);
    const counts = new Map(options.map((option) => [option.id, 0]));
    let total = 0;
    for (const response of Object.values(survey.responses || {})) {
      const optionId = response?.answers?.[question.id];
      if (counts.has(optionId)) {
        counts.set(optionId, counts.get(optionId) + 1);
        total += 1;
      }
    }
    const listed = options
      .map((option) => {
        const count = counts.get(option.id) || 0;
        return {
          optionId: option.id,
          label: option.label,
          color: option.color,
          count,
          custom: customIds.has(option.id),
        };
      })
      .filter((option) => !option.custom || option.count > 0);
    return {
      questionId: question.id,
      question: question.question,
      total,
      options: withLargestRemainderPercents(listed),
    };
  });
}

export function publicSurvey(survey, { includeCounts = false } = {}) {
  return {
    id: survey.id,
    title: survey.title,
    status: survey.status,
    durationSec: survey.durationSec,
    startedAt: survey.startedAt,
    endsAt: survey.endsAt,
    closedAt: survey.closedAt || null,
    questions: survey.questions.map((question) => ({
      id: question.id,
      question: question.question,
      allowCustom: question.allowCustom !== false,
      options: question.options.map(({ id, label, color }) => ({ id, label, color })),
      ...(includeCounts
        ? {
            customOptions: (question.customOptions || []).map(({ id, label }) => ({ id, label })),
          }
        : {}),
    })),
    ...(survey.status === "closed" ? { results: surveyResults(survey) } : {}),
    ...(includeCounts ? { counts: surveyCounts(survey) } : {}),
  };
}

export function personalState(round, playerId, survey = null, profiles = {}) {
  const profile = playerId && profiles && typeof profiles === "object" ? profiles[playerId] || null : null;
  if (survey) {
    const response = playerId && Object.prototype.hasOwnProperty.call(survey.responses, playerId)
      ? survey.responses[playerId]
      : null;
    const answers = response?.answers ? { ...response.answers } : {};
    const customOptions = {};
    const createdCustomOptions = {};
    for (const question of survey.questions) {
      const selected = (question.customOptions || []).find(
        (option) => option.id === answers[question.id],
      );
      if (selected) {
        customOptions[question.id] = { id: selected.id, label: selected.label };
      }
      const created = (question.customOptions || []).find(
        (option) => option.createdBy === playerId,
      );
      if (created) {
        createdCustomOptions[question.id] = { id: created.id, label: created.label };
      }
    }
    return {
      surveyId: survey.id,
      answers,
      customOptions,
      createdCustomOptions,
      updatedAt: response?.updatedAt || null,
      profile,
    };
  }
  if (!round) return profile ? { profile } : null;
  if (round.mode === "hands") {
    return {
      roundId: round.id,
      optionId: null,
      raised: Boolean(playerId && Object.prototype.hasOwnProperty.call(round.hands, playerId)),
      profile,
    };
  }
  const hasVote =
    playerId && Object.prototype.hasOwnProperty.call(round.votes, playerId)
      ? round.votes[playerId]
      : null;
  const createdCustom = playerId
    ? (round.customOptions || []).find((option) => option.createdBy === playerId)
    : null;
  const selectedCustom = hasVote
    ? (round.customOptions || []).find((option) => option.id === hasVote.optionId)
    : null;
  return {
    roundId: round.id,
    optionId: hasVote ? hasVote.optionId : null,
    raised: null,
    customOption: createdCustom ? { id: createdCustom.id, label: createdCustom.label } : null,
    selectedCustomOption: selectedCustom
      ? { id: selectedCustom.id, label: selectedCustom.label }
      : null,
    profile,
  };
}

export function normalizeStoredSession(raw, round) {
  if (!raw || typeof raw !== "object" || !round || round.mode !== "poll") return null;
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) return null;
  if (raw.questions.length > LIMITS.maxQuestions) return null;

  const title = cleanString(raw.title, LIMITS.title) || round.title || "Room Check";
  const questions = [];
  for (const question of raw.questions) {
    try {
      questions.push(
        validateRoundInput({
          mode: "poll",
          title,
          question: question?.question,
          options: Array.isArray(question?.options)
            ? question.options.map((option) => (typeof option === "string" ? option : option?.label))
            : [],
          durationSec: question?.durationSec,
          spinOnTie: question?.spinOnTie,
          allowCustom: question?.allowCustom,
        }),
      );
    } catch {
      return null;
    }
  }

  const index = Number(raw.index);
  if (!Number.isInteger(index) || index < 0 || index >= questions.length) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : crypto.randomUUID(),
    title,
    questions,
    index,
    startedAt: Number(raw.startedAt) || Date.now(),
  };
}

export function normalizeStoredCustomOptions(rawOptions, baseOptions, limit = LIMITS.maxCustomOptions) {
  if (!Array.isArray(rawOptions)) return [];
  const seenIds = new Set((baseOptions || []).map((option) => option.id));
  const seenCreators = new Set();
  const options = [];
  for (const raw of rawOptions) {
    if (options.length >= limit) break;
    const id = typeof raw?.id === "string" && raw.id ? raw.id : "";
    const label = capitalizeFirstLetter(cleanString(raw?.label, LIMITS.option));
    const createdBy = typeof raw?.createdBy === "string" ? raw.createdBy : "";
    if (!id || !label || !/^[a-zA-Z0-9_-]{16,64}$/.test(createdBy)) continue;
    if (seenIds.has(id) || seenCreators.has(createdBy)) continue;
    seenIds.add(id);
    seenCreators.add(createdBy);
    options.push({
      id,
      label,
      color: raw.color || OPTION_COLORS[options.length % OPTION_COLORS.length],
      createdBy,
      normalized: normalizeOptionText(label),
    });
  }
  return options;
}

export function presentationSlidePath(presentationId, slideId, ext) {
  if (!UUID_RE.test(presentationId || "") || !UUID_RE.test(slideId || "")) {
    throw new HttpError(400, "That slide does not exist.");
  }
  const safeExt = ["png", "jpg", "webp"].includes(ext) ? ext : "png";
  return path.join(PRESENTATION_DIR, presentationId, `${slideId}.${safeExt}`);
}

export function normalizeStoredPresentation(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!UUID_RE.test(raw.id || "")) return null;
  if (typeof raw.title !== "string") return null;
  if (!["ready", "live", "closed"].includes(raw.status)) return null;
  if (!Array.isArray(raw.slides)) return null;

  const richFile = path.join(PRESENTATION_DIR, raw.id, "rich.html");
  if ((raw.kind === "rich" || raw.rich) && fs.existsSync(richFile)) {
    let richFileStamp = "1";
    try {
      richFileStamp = String(Math.round(fs.statSync(richFile).mtimeMs));
    } catch {
      // Fall back to a stable version if the file cannot be inspected.
    }
    const richVersion =
      typeof raw.rich?.version === "string" && raw.rich.version
        ? raw.rich.version
        : richFileStamp;
    const slideCount = Math.floor(
      Math.min(
        Math.max(Number(raw.rich?.slideCount) || 1, 1),
        PRESENTATION_MAX_SLIDES,
      ),
    );
    const currentIndex = Math.floor(
      Math.min(Math.max(Number(raw.currentIndex) || 0, 0), slideCount - 1),
    );
    const stepsRaw = Number(raw.richSteps);
    return {
      id: raw.id,
      title: cleanString(raw.title, LIMITS.title) || "Presentation",
      status: raw.status,
      kind: "rich",
      activeView: ["slides", "poll", "hands", "survey"].includes(raw.activeView)
        ? raw.activeView
        : "slides",
      fitMode: raw.fitMode === "page" ? "page" : "width",
      scroll: Number.isFinite(Number(raw.scroll))
        ? Math.min(1, Math.max(0, Number(raw.scroll)))
        : 0,
      rich: { slideCount, version: richVersion },
      richTick: Number(raw.richTick) || 0,
      richStep: Math.max(0, Number(raw.richStep) || 0),
      richSteps: Number.isFinite(stepsRaw) && stepsRaw >= 0 ? stepsRaw : null,
      richCommand: null,
      richCommands: [],
      richActions: [],
      richNotes:
        typeof raw.richNotes === "string"
          ? raw.richNotes.replace(/\r\n?/g, "\n").slice(0, 8000)
          : "",
      slides: [],
      currentIndex,
      controllerToken:
        typeof raw.controllerToken === "string" && raw.controllerToken.length >= 24
          ? raw.controllerToken
          : crypto.randomBytes(24).toString("base64url"),
      createdAt: Number(raw.createdAt) || Date.now(),
      startedAt: Number(raw.startedAt) || null,
      closedAt: Number(raw.closedAt) || null,
    };
  }

  const slides = [];
  for (const slide of raw.slides) {
    if (slides.length >= PRESENTATION_MAX_SLIDES) break;
    if (!slide || !UUID_RE.test(slide.id || "") || typeof slide.name !== "string") continue;
    const ext = PRESENTATION_SLIDE_TYPES.get(slide.type) || (slide.ext === "jpg" ? "jpg" : slide.ext);
    if (!PRESENTATION_SLIDE_TYPES.has(slide.type) && !["png", "jpg", "webp"].includes(ext)) continue;
    const fileExt = ext || PRESENTATION_SLIDE_TYPES.get(slide.type);
    if (!fs.existsSync(presentationSlidePath(raw.id, slide.id, fileExt))) continue;
    const type = PRESENTATION_SLIDE_TYPES.has(slide.type)
      ? slide.type
      : `image/${fileExt === "jpg" ? "jpeg" : fileExt}`;
    slides.push({
      id: slide.id,
      name: cleanString(slide.name, 80) || "Slide",
      type,
      ext: fileExt,
      rotation: [0, 90, 180, 270].includes(Number(slide.rotation)) ? Number(slide.rotation) : 0,
    });
  }
  const currentIndex = Math.floor(
    Math.min(
      Math.max(Number(raw.currentIndex) || 0, 0),
      Math.max(0, slides.length - 1),
    ),
  );
  return {
    id: raw.id,
    title: cleanString(raw.title, LIMITS.title) || "Presentation",
    status: raw.status,
    activeView: ["slides", "poll", "hands", "survey"].includes(raw.activeView)
      ? raw.activeView
      : "slides",
    fitMode: raw.fitMode === "page" ? "page" : "width",
    scroll: Number.isFinite(Number(raw.scroll))
      ? Math.min(1, Math.max(0, Number(raw.scroll)))
      : 0,
    kind: "images",
    rich: null,
    richTick: 0,
    richStep: 0,
    richSteps: null,
    richCommand: null,
    richCommands: [],
    richActions: [],
    richNotes: "",
    slides,
    currentIndex,
    controllerToken:
      typeof raw.controllerToken === "string" && raw.controllerToken.length >= 24
        ? raw.controllerToken
        : crypto.randomBytes(24).toString("base64url"),
    createdAt: Number(raw.createdAt) || Date.now(),
    startedAt: Number(raw.startedAt) || null,
    closedAt: Number(raw.closedAt) || null,
  };
}

export function normalizeStoredSurvey(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (raw.status !== "open" && raw.status !== "closed") return null;
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) return null;
  if (raw.questions.length > LIMITS.maxQuestions) return null;

  const title = cleanString(raw.title, LIMITS.title) || "Room Check";
  const questions = [];
  const questionIds = new Set();
  for (const rawQuestion of raw.questions) {
    const questionText = normalizeQuestion(rawQuestion?.question);
    if (!questionText) return null;
    const questionId =
      typeof rawQuestion?.id === "string" && rawQuestion.id
        ? rawQuestion.id
        : crypto.randomUUID();
    if (questionIds.has(questionId)) return null;
    questionIds.add(questionId);

    if (!Array.isArray(rawQuestion.options)) return null;
    const options = [];
    const optionIds = new Set();
    for (const rawOption of rawQuestion.options) {
      const label = cleanString(rawOption?.label, LIMITS.option);
      const optionId =
        typeof rawOption?.id === "string" && rawOption.id
          ? rawOption.id
          : "o" + (options.length + 1);
      if (!label || optionIds.has(optionId)) return null;
      optionIds.add(optionId);
      options.push({
        id: optionId,
        label,
        color: rawOption.color || OPTION_COLORS[options.length % OPTION_COLORS.length],
      });
    }
    if (options.length < LIMITS.minOptions || options.length > LIMITS.maxOptions) return null;
    const customOptions = normalizeStoredCustomOptions(rawQuestion.customOptions, options);
    questions.push({
      id: questionId,
      question: questionText,
      options,
      customOptions,
      allowCustom: rawQuestion.allowCustom !== false,
    });
  }

  const responses = {};
  for (const [playerId, response] of Object.entries(raw.responses || {})) {
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(playerId) || !response || typeof response !== "object") {
      continue;
    }
    const answers = {};
    for (const [questionId, optionId] of Object.entries(response.answers || {})) {
      const question = questions.find((entry) => entry.id === questionId);
      if (question && allOptions(question).some((option) => option.id === optionId)) {
        answers[questionId] = optionId;
      }
    }
    if (Object.keys(answers).length > 0) {
      responses[playerId] = {
        answers,
        updatedAt: Number(response.updatedAt) || Date.now(),
      };
    }
  }

  let durationSec = Number(raw.durationSec) || 0;
  if (durationSec !== 0 && (durationSec < 60 || durationSec > LIMITS.maxSurveyDuration)) {
    durationSec = 0;
  }
  const startedAt = Number(raw.startedAt) || Date.now();
  let endsAt = Number(raw.endsAt) || null;
  if (durationSec > 0) {
    endsAt = endsAt || startedAt + durationSec * 1000;
  } else {
    endsAt = null;
  }
  const status = raw.status;
  const closedAt = status === "closed" ? Number(raw.closedAt) || Date.now() : null;

  return {
    id: raw.id,
    title,
    questions,
    responses,
    status,
    durationSec,
    startedAt,
    endsAt,
    closedAt,
    revealReason: raw.revealReason || null,
  };
}
