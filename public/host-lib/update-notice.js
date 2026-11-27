/*
 * Room Check — update notice
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

const UPDATE_DISMISSED_KEY = "roomcheck.updateDismissed.v1";

export function createUpdateNotice({ elements, api }) {
  const { notice, title, copy, dismiss } = elements;

  async function load() {
    if (!notice || !title || !copy) return;
    try {
      const payload = await api("/api/update");
      const update = payload?.update;
      if (!update?.updateAvailable || !update.latestVersion) {
        notice.hidden = true;
        return;
      }
      if (localStorage.getItem(UPDATE_DISMISSED_KEY) === update.latestVersion) {
        notice.hidden = true;
        return;
      }
      notice.dataset.version = update.latestVersion;
      title.textContent = `Room Check ${update.latestVersion} is available.`;
      copy.textContent =
        "A newer release is ready. Review the update instructions before changing this install.";
      notice.hidden = false;
    } catch {
      notice.hidden = true;
    }
  }

  function bindDismiss() {
    dismiss?.addEventListener("click", () => {
      if (notice?.dataset.version) {
        try {
          localStorage.setItem(UPDATE_DISMISSED_KEY, notice.dataset.version);
        } catch {
          // Dismissal is a convenience; storage may be unavailable.
        }
      }
      if (notice) notice.hidden = true;
    });
  }

  return { load, bindDismiss };
}
