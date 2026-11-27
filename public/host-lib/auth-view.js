/*
 * Room Check — host authentication view
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

export function createAuthView({ elements }) {
  const {
    hostApp,
    loginView,
    loginForm,
    authSetupForm,
    authEyebrow,
    authTitle,
    authLede,
    authFootnote,
    loginError,
    authSetupError,
    passwordInput,
    setupCodeInput,
    newPasswordInput,
    confirmPasswordInput,
  } = elements;

  function showAuth(mode = "login", message = "") {
    const isSetup = mode === "setup";
    hostApp.hidden = true;
    loginView.hidden = false;
    loginForm.hidden = isSetup;
    authSetupForm.hidden = !isSetup;

    authEyebrow.textContent = isSetup ? "First-run setup" : "Interactions";
    authTitle.textContent = isSetup ? "Claim this room." : "Take the stage.";
    authLede.textContent = isSetup
      ? "Create the password that protects interactions on this device. You only need to do this once."
      : "Enter the host password to open the control room.";
    authFootnote.textContent = isSetup
      ? "The one-time setup code is printed in the terminal running Room Check."
      : "Keep this page on your laptop and never share the password.";

    loginError.hidden = true;
    authSetupError.hidden = true;
    passwordInput.value = "";
    setupCodeInput.value = "";
    newPasswordInput.value = "";
    confirmPasswordInput.value = "";

    if (message) {
      const target = isSetup ? authSetupError : loginError;
      target.textContent = message;
      target.hidden = false;
    }

    requestAnimationFrame(() => {
      if (isSetup) setupCodeInput.focus();
      else passwordInput.focus();
    });
  }

  return { show: showAuth };
}
