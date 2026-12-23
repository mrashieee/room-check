/*
 * Room Check — public state projections
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { state } from "./runtime.mjs";
import {
  buildResults,
  publicPresentation,
  publicSurvey,
  publicTieBreak,
  voteCount,
} from "./domain.mjs";
import { describeInteraction, roomPhase } from "../state-machines.mjs";

/** @deprecated Legacy multi-question poll sequence; the host UI uses surveys. */
export function publicSession() {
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

export function publicState({ includeCounts = false, includeSlides = false, slideToken = "" } = {}) {
  if (state.survey) {
    const survey = state.survey;
    return {
      now: Date.now(),
      round: null,
      session: null,
      survey: publicSurvey(survey, { includeCounts }),
      presentation: publicPresentation(state.presentation, { includeSlides, slideToken }),
      theme: state.theme,
      hostProfile: state.hostProfile,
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
      hostProfile: state.hostProfile,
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
      hostProfile: state.hostProfile,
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
    hostProfile: state.hostProfile,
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
