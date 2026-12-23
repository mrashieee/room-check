/*
 * Room Check — local guest/presenter profiles
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

export const PROFILE_AVATARS = [
  "🎤",
  "🦊",
  "🐼",
  "🐸",
  "🦉",
  "🐙",
  "🦄",
  "🐳",
  "🌵",
  "⚡",
  "🌟",
  "🎧",
  "🎨",
  "🚀",
  "🧠",
  "🍀",
];

export const PROFILE_COLORS = ["lime", "coral", "blue", "pink", "violet", "sand", "mint", "ice", "peach", "rose"];
export const PROFILE_NAME_MIN = 2;
export const PROFILE_NAME_MAX = 24;
export const PROFILE_DEFAULT_AVATAR = PROFILE_AVATARS[1];
export const PROFILE_DEFAULT_COLOR = "lime";

export function cleanProfileName(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROFILE_NAME_MAX);
}

export function normalizeProfile(value) {
  if (!value || typeof value !== "object") return null;
  const name = cleanProfileName(value.name);
  if (name.length < PROFILE_NAME_MIN) return null;
  const avatar = PROFILE_AVATARS.includes(value.avatar) ? value.avatar : PROFILE_DEFAULT_AVATAR;
  const color = PROFILE_COLORS.includes(value.color) ? value.color : PROFILE_DEFAULT_COLOR;
  return { name, avatar, color, updatedAt: Number(value.updatedAt) || Date.now() };
}

export function normalizeHostProfile(value) {
  const profile = normalizeProfile(value);
  if (profile) return { name: profile.name, avatar: profile.avatar, color: profile.color };
  return { name: "Presenter", avatar: PROFILE_AVATARS[0], color: PROFILE_DEFAULT_COLOR };
}
