/*
 * Room Check — host question drafts and JSON import
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

export const MAX_OPTIONS = 10;
export const MAX_QUESTIONS = 20;
export const DEFAULT_OPTIONS = ["Electric", "Warming up", "Need coffee", "Send help"];
export const OPTION_COLORS = ["lime", "coral", "blue", "pink", "violet", "sand", "mint", "ice", "peach", "rose"];

const IMPORT_DURATIONS = new Set([0, 30, 60, 90, 120]);

export function defaultQuestionDraft({ blank = false } = {}) {
  return {
    question: blank ? "" : "How’s the energy in the room right now?",
    options: [...DEFAULT_OPTIONS],
    durationSec: 60,
    spinOnTie: true,
    allowCustom: true,
  };
}

export function normalizeQuestionDraft(raw) {
  return {
    question: typeof raw?.question === "string" ? raw.question : "",
    options: normalizeOptions(raw?.options).map((option) => option.label),
    durationSec: Number.isFinite(Number(raw?.durationSec)) ? Number(raw.durationSec) : 60,
    spinOnTie: raw?.spinOnTie !== false,
    allowCustom: raw?.allowCustom !== false && raw?.allowCustom !== "false",
  };
}

export function normalizeQuestionDrafts(rawQuestions, fallback = null) {
  const source = Array.isArray(rawQuestions) && rawQuestions.length ? rawQuestions : null;
  if (source) return source.slice(0, MAX_QUESTIONS).map(normalizeQuestionDraft);
  if (fallback?.question) return [normalizeQuestionDraft(fallback)];
  return [defaultQuestionDraft()];
}

export function normalizeOptions(labels) {
  const source = Array.isArray(labels) && labels.length ? labels : DEFAULT_OPTIONS;
  return source.slice(0, MAX_OPTIONS).map((label) => {
    if (typeof label === "string") return { label };
    if (label && typeof label === "object" && typeof label.label === "string") {
      return { label: label.label };
    }
    return { label: "" };
  });
}

function importedAnswerLabels(item) {
  const raw = item?.answers ?? item?.options ?? item?.answer;
  if (typeof raw === "string") return [raw];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((answer) => (typeof answer === "string" ? answer : answer?.label))
    .filter((answer) => typeof answer === "string")
    .map((answer) => answer.trim())
    .filter(Boolean);
}

export function parseImportedQuestions(payload) {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.questions)
      ? payload.questions
      : payload && typeof payload === "object"
        ? [payload]
        : null;

  if (!list || list.length === 0) {
    throw new Error('Use a JSON array or an object with a "questions" array.');
  }
  if (list.length > MAX_QUESTIONS) {
    throw new Error(`Keep the import to ${MAX_QUESTIONS} questions or fewer.`);
  }
  const topLevelAllowCustom = Array.isArray(payload)
    ? undefined
    : (payload?.allowCustom ?? payload?.writeIns);

  return list.map((item, index) => {
    const label = `Question ${index + 1}`;
    const question = typeof item?.question === "string" ? item.question.trim() : "";
    if (!question) throw new Error(`${label}: add a "question" attribute.`);
    if (question.length > 160) throw new Error(`${label}: keep the question under 160 characters.`);

    const answers = importedAnswerLabels(item);
    if (answers.length < 2) throw new Error(`${label}: add at least two answers.`);
    if (answers.length > MAX_OPTIONS) throw new Error(`${label}: keep it to ten answers or fewer.`);
    if (answers.some((answer) => answer.length > 52)) {
      throw new Error(`${label}: keep each answer under 52 characters.`);
    }
    const unique = new Set(answers.map((answer) => answer.toLocaleLowerCase()));
    if (unique.size !== answers.length) {
      throw new Error(`${label}: each answer needs to be different.`);
    }

    const rawDuration = item?.durationSec ?? item?.duration ?? item?.timer ?? 60;
    const durationSec = Number(rawDuration);
    if (!IMPORT_DURATIONS.has(durationSec)) {
      throw new Error(`${label}: use a duration of 0, 30, 60, 90 or 120 seconds.`);
    }

    const rawAllowCustom =
      item?.allowCustom ?? item?.writeIns ?? topLevelAllowCustom ?? true;
    return {
      question,
      options: answers,
      durationSec,
      spinOnTie: item?.spinOnTie !== false && item?.tieBreaker !== false,
      allowCustom: rawAllowCustom !== false && rawAllowCustom !== "false",
    };
  });
}
