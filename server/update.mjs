/*
 * Room Check — GitHub release check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import fs from "node:fs";
import path from "node:path";
import {
  CURRENT_VERSION,
  ROOT,
  UPDATE_API_URL,
  UPDATE_CACHE_MS,
  UPDATE_CHECK_ENABLED,
  UPDATE_ERROR_CACHE_MS,
  UPDATE_FORCE_COOLDOWN_MS,
  UPDATE_REPO,
} from "./config.mjs";
import { cleanString } from "./domain.mjs";

let updateCache = null;
let updateCacheAt = 0;
let updateCheckPromise = null;
let updateLastForceAt = 0;

function parseVersionParts(value) {
  return String(value || "")
    .replace(/^v/i, "")
    .split(/[.+-]/)
    .slice(0, 3)
    .map((part) => {
      const number = Number.parseInt(part, 10);
      return Number.isFinite(number) ? number : 0;
    });
}

function compareVersions(left, right) {
  const a = parseVersionParts(left);
  const b = parseVersionParts(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] > b[index]) return 1;
    if (a[index] < b[index]) return -1;
  }
  return 0;
}

function updateInstallMode() {
  return fs.existsSync(path.join(ROOT, ".git")) ? "git" : "archive";
}

export async function getUpdateStatus({ force = false } = {}) {
  const now = Date.now();
  const base = {
    currentVersion: CURRENT_VERSION,
    installMode: updateInstallMode(),
    updateAvailable: false,
    latestVersion: null,
    releaseName: null,
    releaseUrl: null,
    releaseNotes: null,
    publishedAt: null,
    checkedAt: updateCacheAt || null,
    error: null,
    disabled: !UPDATE_CHECK_ENABLED,
  };

  if (!UPDATE_CHECK_ENABLED) {
    return { ...base, error: "Update checks are disabled." };
  }

  try {
    const updateUrl = new URL(UPDATE_API_URL);
    if (updateUrl.protocol !== "https:") {
      throw new Error("UPDATE_API_URL must be an https:// URL.");
    }
  } catch (error) {
    const failed = {
      ...base,
      checkedAt: Date.now(),
      error: error?.message || "UPDATE_API_URL is not a valid URL.",
    };
    updateCache = failed;
    updateCacheAt = Date.now();
    return failed;
  }

  const cacheAge = updateCacheAt ? now - updateCacheAt : Infinity;
  const cacheLimit = updateCache?.error ? UPDATE_ERROR_CACHE_MS : UPDATE_CACHE_MS;
  if (!force && updateCache && cacheAge < cacheLimit) {
    return updateCache;
  }
  if (force && updateCache && now - updateLastForceAt < UPDATE_FORCE_COOLDOWN_MS) {
    return updateCache;
  }
  if (updateCheckPromise) return updateCheckPromise;

  if (force) updateLastForceAt = now;
  updateCheckPromise = (async () => {
    try {
      const response = await fetch(UPDATE_API_URL, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "room-check-update-check",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        throw new Error(`GitHub returned ${response.status}. Try again later.`);
      }
      const release = await response.json();
      const latestVersion = String(release.tag_name || release.name || "").replace(/^v/i, "");
      if (!/^\d+\.\d+\.\d+/.test(latestVersion)) {
        throw new Error("The latest release does not have a valid version tag.");
      }
      const update = {
        ...base,
        latestVersion,
        updateAvailable: compareVersions(latestVersion, CURRENT_VERSION) > 0,
        releaseName: cleanString(release.name, 120) || `v${latestVersion}`,
        releaseUrl: /^https:\/\/github\.com\//i.test(String(release.html_url || ""))
          ? release.html_url
          : `https://github.com/${UPDATE_REPO}/releases/tag/v${latestVersion}`,
        releaseNotes: typeof release.body === "string" ? release.body.slice(0, 8000) : "",
        publishedAt: release.published_at || null,
        checkedAt: Date.now(),
        error: null,
      };
      updateCache = update;
      updateCacheAt = Date.now();
      return update;
    } catch (error) {
      const failed = {
        ...base,
        checkedAt: Date.now(),
        error: error?.message || "Could not check for updates.",
      };
      updateCache = failed;
      updateCacheAt = Date.now();
      return failed;
    } finally {
      updateCheckPromise = null;
    }
  })();

  return updateCheckPromise;
}
