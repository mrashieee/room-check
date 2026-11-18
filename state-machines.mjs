/*
 * Room Check domain state contract
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * Pure projections over the server's in-memory state. Keep this module free of
 * timers, persistence and HTTP so every surface and every test agrees on one
 * definition of the room.
 */

/**
 * The interaction is one machine with three shapes: poll, hands and survey.
 * `phase` is the public state; `active` means the room can still act on it.
 */
export function describeInteraction(state) {
  if (state.survey) {
    const open = state.survey.status === "open";
    return { kind: "survey", phase: open ? "open" : "closed", active: open };
  }
  if (state.round) {
    if (state.round.mode === "hands") {
      const open = state.round.status === "open";
      return { kind: "hands", phase: open ? "open" : "closed", active: open };
    }
    const revealed = state.round.status === "revealed";
    return { kind: "poll", phase: revealed ? "revealed" : "open", active: !revealed };
  }
  return { kind: null, phase: "none", active: false };
}

/**
 * The room is orthogonal to the presentation. A live deck can coexist with an
 * open poll; an ended room is only the absence of an interaction plus a close
 * marker. Keep this derivation in one place so every surface agrees.
 */
export function roomPhase(state) {
  const interaction = describeInteraction(state);
  if (interaction.kind === "survey") {
    return interaction.phase === "closed" ? "survey_closed" : "survey_open";
  }
  if (interaction.kind === "hands") {
    return interaction.phase === "closed" ? "hands_closed" : "hands_open";
  }
  if (interaction.kind === "poll") {
    return interaction.phase === "revealed" ? "poll_revealed" : "poll_open";
  }
  return state.sessionClosedAt ? "ended" : "idle";
}
