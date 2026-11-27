/*
 * Room Check — interaction lifecycle
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { LIMITS } from "./config.mjs";
import { HttpError } from "./errors.mjs";
import {
  allOptions,
  createRound,
  resolveCustomOption,
} from "./domain.mjs";
import { scheduleSave } from "./persistence.mjs";
import { broadcastState } from "./events.mjs";
import { state } from "./runtime.mjs";

let revealTimer = null;
let tieBreakTimer = null;
let surveyTimer = null;

export function clearInteractionTimers() {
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
export function armRevealTimer() {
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

export function armTieBreakTimer() {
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

export function completeTieBreak() {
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

export function revealRound(reason) {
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

export function openRound(details) {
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
export function startSession(details) {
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

export function armSurveyTimer() {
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

export function startSurvey(details) {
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

export function closeSurvey(reason = "host") {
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

export function submitSurveyAnswer(playerId, questionId, optionId, customLabel = "") {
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
export function advanceSession() {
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

export function startPresentationInteraction(mode, details) {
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

export function endPresentationInteraction() {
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

export function resetRound() {
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  state.sessionClosedAt = null;
  if (state.presentation?.status === "live") state.presentation.activeView = "slides";
  scheduleSave();
  broadcastState();
}

export function endRoomSession() {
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

export function endSession() {
  // Backward-compatible "finish survey" behavior: an open survey closes and
  // keeps its results on /join. Explicit End session uses endRoomSession().
  if (state.survey?.status === "open") {
    closeSurvey("host");
    return;
  }
  endRoomSession();
}


export function currentInteractionTimers() {
  return { revealTimer, tieBreakTimer, surveyTimer };
}
