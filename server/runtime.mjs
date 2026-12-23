/*
 * Room Check — live server state
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * The single in-process state object. Modules mutate its properties; the
 * object identity stays stable so every service sees the same room.
 */

import { DEFAULT_THEME, normalizeTheme } from "../public/theme-config.js";
import { normalizeHostProfile } from "../public/profile-config.js";

/** @type {{round: any, survey: any, session: any, presentation: any, sessionClosedAt: number|null, theme: any, profiles: Record<string, any>, hostProfile: any}} */
export const state = {
  round: null,
  survey: null,
  session: null,
  presentation: null,
  sessionClosedAt: null,
  theme: normalizeTheme(DEFAULT_THEME),
  profiles: {},
  hostProfile: normalizeHostProfile(null),
};

/** Saved custom palettes. Kept as an object so the list can be replaced. */
export const palettes = {
  list: [],
};
