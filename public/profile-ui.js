/*
 * Room Check — shared profile dialog
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import {
  PROFILE_AVATARS,
  PROFILE_COLORS,
  PROFILE_DEFAULT_AVATAR,
  PROFILE_DEFAULT_COLOR,
  cleanProfileName,
} from "./profile-config.js";

export function createProfileDialog({
  dialog,
  form,
  nameInput,
  avatarGrid,
  colorGrid,
  error,
  closeButton,
  skipButton,
  saveButton,
  onSave,
  onSkip,
  onClose,
}) {
  let selectedAvatar = PROFILE_DEFAULT_AVATAR;
  let selectedColor = PROFILE_DEFAULT_COLOR;
  let saving = false;

  function renderChoices() {
    avatarGrid.replaceChildren();
    for (const avatar of PROFILE_AVATARS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "profile-avatar-option";
      button.textContent = avatar;
      button.setAttribute("aria-label", `Choose ${avatar} avatar`);
      button.setAttribute("aria-pressed", String(avatar === selectedAvatar));
      button.addEventListener("click", () => {
        selectedAvatar = avatar;
        renderChoices();
      });
      avatarGrid.append(button);
    }
    colorGrid.replaceChildren();
    for (const color of PROFILE_COLORS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "profile-color-option";
      button.dataset.color = color;
      button.setAttribute("aria-label", `Choose ${color} colour`);
      button.setAttribute("aria-pressed", String(color === selectedColor));
      button.addEventListener("click", () => {
        selectedColor = color;
        renderChoices();
      });
      colorGrid.append(button);
    }
  }

  function open(profile = null) {
    selectedAvatar = profile?.avatar || PROFILE_DEFAULT_AVATAR;
    selectedColor = profile?.color || PROFILE_DEFAULT_COLOR;
    nameInput.value = profile?.name || "";
    if (error) {
      error.hidden = true;
      error.textContent = "";
    }
    renderChoices();
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => nameInput.focus());
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  function setBusy(busy) {
    saving = busy;
    if (saveButton) {
      saveButton.disabled = busy;
      saveButton.textContent = busy ? "Saving…" : "Save profile";
    }
    if (nameInput) nameInput.disabled = busy;
  }

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) return;
    const name = cleanProfileName(nameInput.value);
    if (name.length < 2) {
      if (error) {
        error.textContent = "Use at least 2 characters for your name.";
        error.hidden = false;
      }
      nameInput.focus();
      return;
    }
    setBusy(true);
    try {
      await onSave({ name, avatar: selectedAvatar, color: selectedColor });
      close();
    } catch (saveError) {
      if (error) {
        error.textContent = saveError?.message || "Could not save your profile. Try again.";
        error.hidden = false;
      }
    } finally {
      setBusy(false);
    }
  });

  closeButton?.addEventListener("click", () => {
    onClose?.();
    close();
  });
  skipButton?.addEventListener("click", () => {
    onSkip?.();
    close();
  });
  dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) {
      onClose?.();
      close();
    }
  });
  dialog?.addEventListener("close", () => {
    onClose?.();
  });

  return {
    open,
    close,
    isOpen: () => Boolean(dialog?.open),
  };
}
