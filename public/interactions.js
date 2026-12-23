/*
 * Room Check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import {
  $,
  $$,
  ApiError,
  LiveConnection,
  api,
  copyText,
  formatClock,
  formatList,
  formatVoteCount,
  launchConfetti,
  pluralize,
  renderConnection,
  showToast,
} from "./common.js";
import { applyTheme, loadTheme } from "./theme.js";
import { contrastRatio } from "./theme-config.js";
import { initCustomizer, openCustomizer } from "./customizer.js";
import { chooseInitialJoinUrl } from "./join-url.js";
import { createWheel } from "./host-lib/wheel.js";
import { createSurveyView } from "./host-lib/survey.js";
import { createHostConnection } from "./host-lib/connection.js";
import { createAuthView } from "./host-lib/auth-view.js";
import { createUpdateNotice } from "./host-lib/update-notice.js";
import { createProfileDialog } from "./profile-ui.js";
import {
  DEFAULT_OPTIONS,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  OPTION_COLORS,
  defaultQuestionDraft,
  normalizeOptions,
  normalizeQuestionDraft,
  normalizeQuestionDrafts,
  parseImportedQuestions,
} from "./host-lib/draft.js";

const DRAFT_KEY = "roomcheck.hostDraft.v2";
const LEGACY_DRAFT_KEY = "roomcheck.hostDraft.v1";
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
const TIMER_CIRCUMFERENCE = 2 * Math.PI * 52;
const nextPath = (() => {
  const value = new URLSearchParams(location.search).get("next") || "";
  if (!value) return "";
  try {
    const next = new URL(value, location.origin);
    if (next.origin !== location.origin) return "";
    return next.pathname + next.search + next.hash;
  } catch {
    return "";
  }
})();

const loginView = $("#login-view");
const hostApp = $("#host-app");
const authEyebrow = $("#auth-eyebrow");
const authTitle = $("#auth-title");
const authLede = $("#auth-lede");
const authFootnote = $("#auth-footnote");
const loginForm = $("#login-form");
const loginError = $("#login-error");
const passwordInput = $("#password-input");
const loginSubmit = $("#login-submit");
const authSetupForm = $("#auth-setup-form");
const authSetupError = $("#setup-error");
const setupCodeInput = $("#setup-code");
const newPasswordInput = $("#new-password");
const confirmPasswordInput = $("#confirm-password");
const authSetupSubmit = $("#setup-submit");
const setupView = $("#setup-view");
const openStage = $("#open-stage");
const resultsStage = $("#results-stage");
const surveyStage = $("#survey-stage");
const setupForm = $("#setup-form");
const modeChoices = $("#mode-choices");
const sessionBuilder = $("#session-builder");
const multiQuestionToggle = $("#multi-question-toggle");
const importQuestionsInput = $("#import-questions-input");
const exportQuestionsButton = $("#export-questions");
const sessionCount = $("#session-count");
const questionList = $("#question-list");
const addQuestionButton = $("#add-question");
const removeQuestionButton = $("#remove-question");
const questionEditorNav = $("#question-editor-nav");
const questionPrevButton = $("#question-prev");
const questionNextButton = $("#question-next");
const questionEditorLabel = $("#question-editor-label");
const questionEditorHead = $(".question-editor-head");
const questionTimerField = $("#question-timer-field");
const questionTieField = $("#question-tie-field");
const surveyTimerField = $("#survey-timer-field");
const surveyTimerChoices = $("#survey-timer-choices");
const modeHint = $("#mode-hint");
const startButtonLabel = $("#start-button-label");
const setupSubmitNote = $("#setup-submit-note");
const optionEditor = $("#option-editor");
const addOptionButton = $("#add-option");
const questionInput = $("#question-input");
const questionCount = $("#question-count");
const titleInput = $("#game-title");
const spinOnTieInput = $("#spin-on-tie");
const allowCustomInput = $("#allow-custom");
const joinUrlInput = $("#join-url-input");
const setupUrl = $("#setup-url");
const setupQr = $("#setup-qr");
const stageQr = $("#stage-qr");
const surveyQr = $("#survey-qr");
const stageUrl = $("#stage-url");
const surveyUrl = $("#survey-url");
const surveyQrPanel = $("#survey-qr-panel");
const stageTitle = $("#stage-title");
const stageQuestion = $("#stage-question");
const stageVoteCount = $("#stage-vote-count");
const stageChoiceCount = $("#stage-choice-count");
const stageLiveLabel = $("#stage-live-label");
const stageLede = $("#stage-lede");
const stageStatLabel = $("#stage-stat-label");
const stageDetailNote = $("#stage-detail-note");
const stageShortcuts = $("#stage-shortcuts");
const stageProgress = $("#stage-progress");
const stageCustomOptions = $("#stage-custom-options");
const surveyStageEyebrow = $("#survey-stage-eyebrow");
const surveyStageTitle = $("#survey-stage-title");
const surveyTotal = $("#survey-total");
const surveyTotalLabel = $("#survey-total-label");
const surveyTimer = $("#survey-timer");
const surveyQuestionList = $("#survey-question-list");
const surveyFootnote = $("#survey-footnote");
const surveyBackButton = $("#survey-back-button");
const surveyFinishButton = $("#survey-finish-button");
const surveyResultsButton = $("#survey-results-button");
const surveyResultsStage = $("#survey-results-stage");
const surveyResultsQuestion = $("#survey-results-question");
const surveyResultsIndexLabel = $("#survey-results-index");
const surveyResultsTotal = $("#survey-results-total");
const surveyResultBars = $("#survey-result-bars");
const surveyResultsPrev = $("#survey-results-prev");
const surveyResultsNext = $("#survey-results-next");
const surveyResultsBack = $("#survey-results-back");
const handsGlyph = $("#hands-glyph");
const revealButton = $("#reveal-button");
const hostConnection = $("#host-connection");
const hostConnectionLabel = $("#host-connection-label");
const hostProfileButton = $("#host-profile-button");
const hostProfileChipAvatar = $("#host-profile-chip-avatar");
const hostProfileChipName = $("#host-profile-chip-name");
const hostProfileDialogElement = $("#host-profile-dialog");
const hostProfileForm = $("#host-profile-form");
const hostProfileNameInput = $("#host-profile-name-input");
const hostProfileAvatarGrid = $("#host-profile-avatar-grid");
const hostProfileColorGrid = $("#host-profile-color-grid");
const hostProfileError = $("#host-profile-error");
const hostProfileClose = $("#host-profile-close");
const hostProfileSkip = $("#host-profile-skip");
const hostProfileSave = $("#host-profile-save");
const toast = $("#toast");
const sessionEndedNotice = $("#session-ended-notice");
const startNewSessionButton = $("#start-new-session");
const timerDial = $("#timer-dial");
const timerValue = $("#timer-value");
const timerLabel = $("#timer-label");
const timerRingValue = $("#timer-ring-value");
const confettiCanvas = $("#confetti-canvas");
const fullscreenButton = $("#fullscreen-button");
const endSessionButton = $("#end-session-button");
const endPresentationButton = $("#host-end-presentation");
const updateNotice = $("#update-notice");
const updateNoticeTitle = $("#update-notice-title");
const updateNoticeCopy = $("#update-notice-copy");
const updateDismiss = $("#update-dismiss");
const resultsEyebrowHost = $("#results-eyebrow-host");
const nextQuestionButton = $("#next-question-button");
const againButton = $("#again-button");
const newQuestionButton = $("#new-question-button");
const wheelOverlay = $("#wheel-overlay");
const wheelPanel = $(".wheel-panel");
const wheelDisc = $("#wheel-disc");
const wheelLegend = $("#wheel-legend");
const wheelTitle = $("#wheel-title");
const wheelSubtitle = $("#wheel-subtitle");
const wheelStatus = $("#wheel-status");
const wheelSpinButton = $("#wheel-spin-button");
const wheelResult = $("#wheel-result");
const wheel = createWheel({
  elements: {
    overlay: wheelOverlay,
    panel: wheelPanel,
    disc: wheelDisc,
    legend: wheelLegend,
    title: wheelTitle,
    subtitle: wheelSubtitle,
    status: wheelStatus,
    spinButton: wheelSpinButton,
    result: wheelResult,
  },
  applyState,
  applyChoiceInk,
});

const surveyView = createSurveyView({
  elements: {
    stageEyebrow: surveyStageEyebrow,
    stageTitle: surveyStageTitle,
    total: surveyTotal,
    totalLabel: surveyTotalLabel,
    timer: surveyTimer,
    questionList: surveyQuestionList,
    footnote: surveyFootnote,
    backButton: surveyBackButton,
    finishButton: surveyFinishButton,
    resultsButton: surveyResultsButton,
    resultsStage: surveyResultsStage,
    resultsQuestion: surveyResultsQuestion,
    resultsIndexLabel: surveyResultsIndexLabel,
    resultsTotal: surveyResultsTotal,
    resultBars: surveyResultBars,
    resultsPrev: surveyResultsPrev,
    resultsNext: surveyResultsNext,
    qrPanel: surveyQrPanel,
    qrImage: surveyQr,
    url: surveyUrl,
  },
  setView,
  getRoundState: () => roundState,
  getJoinUrl: () => joinUrl,
  qrImageUrl,
  getNow: () => hostLink.get()?.serverNow() ?? Date.now(),
});


const updateNoticeView = createUpdateNotice({
  elements: { notice: updateNotice, title: updateNoticeTitle, copy: updateNoticeCopy, dismiss: updateDismiss },
  api,
});

const authView = createAuthView({
  elements: {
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
  },
});

const hostLink = createHostConnection({
  elements: { connectionPill: hostConnection, connectionLabel: hostConnectionLabel },
  applyState,
  handleAuthFailure,
});

let roundState = null;
let currentView = "boot";
let lastRound = null;
let lastSession = null;
let draftQuestions = [];
let activeQuestionIndex = 0;
let renderedOpenRoundId = null;
let renderedResultsSignature = null;
let celebratedRoundId = null;
let options = [];
let joinUrl = "";
let clockTimer = null;
let qrTimer = null;
let saveDraftTimer = null;
let actionInFlight = false;
let allowUnload = false;
let config = null;

function sessionProgressText(session) {
  return session && session.total > 1 ? `Question ${session.index} of ${session.total}` : "";
}

function setView(view) {
  currentView = view;
  setupView.hidden = view !== "setup";
  openStage.hidden = view !== "open";
  resultsStage.hidden = view !== "results";
  surveyStage.hidden = view !== "survey";
  surveyResultsStage.hidden = view !== "surveyResults";
}

function handleAuthFailure() {
  hostLink.close();
  stopClock();
  hostLink.stopPolling();
  authView.show("login", "Your host session expired. Enter your password again.");
}

function handleActionError(error, fallback = "That didn’t work. Try again.") {
  if (error instanceof ApiError && error.status === 401) {
    handleAuthFailure();
    return;
  }
  showToast(toast, error?.message || fallback, 4200);
}

function debounceSaveDraft() {
  clearTimeout(saveDraftTimer);
  saveDraftTimer = setTimeout(() => saveDraft(), 250);
}

function isMultiQuestionMode() {
  return readMode() === "poll" && multiQuestionToggle.checked;
}

function focusQuestionInput() {
  questionInput.focus();
  questionInput.select();
}

function captureActiveQuestion() {
  const current = draftQuestions[activeQuestionIndex];
  if (!current) return;
  current.question = questionInput.value;
  current.options = options.map((option) => option.label);
  current.durationSec = readDuration();
  current.spinOnTie = spinOnTieInput.checked;
  current.allowCustom = allowCustomInput.checked;
}

function currentDraft() {
  captureActiveQuestion();
  return {
    version: 2,
    mode: readMode(),
    multi: multiQuestionToggle.checked,
    surveyDurationSec: readSurveyDuration(),
    title: titleInput.value.trim(),
    joinUrl,
    joinUrlConfig: config?.joinUrl || "",
    allowCustom: allowCustomInput.checked,
    questions: draftQuestions.map((question) => ({
      question: question.question,
      options: [...question.options],
      durationSec: question.durationSec,
      spinOnTie: question.spinOnTie,
      allowCustom: question.allowCustom !== false,
    })),
    activeIndex: activeQuestionIndex,
  };
}

function saveDraft() {
  if (!draftQuestions.length) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(currentDraft()));
  } catch {
    // Drafts are a convenience only.
  }
}

function loadDraft() {
  for (const key of [DRAFT_KEY, LEGACY_DRAFT_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") continue;
      if (Array.isArray(parsed.questions)) return parsed;
      if (typeof parsed.question === "string") {
        return {
          version: 2,
          mode: parsed.mode === "hands" ? "hands" : "poll",
          title: parsed.title,
          questions: [normalizeQuestionDraft(parsed)],
          activeIndex: 0,
        };
      }
    } catch {
      // Try the next draft format.
    }
  }
  return null;
}

function loadActiveQuestion() {
  const current = draftQuestions[activeQuestionIndex] || defaultQuestionDraft();
  options = normalizeOptions(current.options);
  questionInput.value = current.question || "";
  setTimerChoice(Number.isFinite(Number(current.durationSec)) ? Number(current.durationSec) : 60);
  spinOnTieInput.checked = current.spinOnTie !== false;
  allowCustomInput.checked = current.allowCustom !== false;
  updateQuestionCount();
  renderOptionEditor();
  updateQuestionBuilder();
}

function updateQuestionBuilder() {
  if (!questionList || !sessionCount || !questionEditorLabel) return;
  const multi = isMultiQuestionMode();
  const last = activeQuestionIndex >= draftQuestions.length - 1;
  sessionCount.textContent = `${draftQuestions.length} ${pluralize(draftQuestions.length, "question")}`;
  questionEditorLabel.textContent = `Editing question ${activeQuestionIndex + 1} of ${draftQuestions.length}`;
  removeQuestionButton.disabled = draftQuestions.length <= 1;
  addQuestionButton.disabled = draftQuestions.length >= MAX_QUESTIONS;
  if (questionEditorNav) questionEditorNav.hidden = !multi;
  if (questionPrevButton) questionPrevButton.disabled = activeQuestionIndex <= 0;
  if (questionNextButton) {
    questionNextButton.disabled = last && draftQuestions.length >= MAX_QUESTIONS;
    questionNextButton.textContent = last ? "Add question" : "Next question";
  }

  questionList.replaceChildren();
  draftQuestions.forEach((question, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "question-card";
    card.classList.toggle("is-active", index === activeQuestionIndex);
    card.dataset.index = String(index);
    card.setAttribute("aria-label", `Edit question ${index + 1}`);

    const number = document.createElement("span");
    number.className = "question-card-number";
    number.textContent = String(index + 1).padStart(2, "0");

    const copy = document.createElement("span");
    copy.className = "question-card-copy";
    const title = document.createElement("strong");
    title.textContent = question.question.trim() || "Untitled question";
    const meta = document.createElement("small");
    const timer =
      question.durationSec > 0 ? `${question.durationSec}s timer` : "manual reveal";
    const answers = question.options.filter(Boolean).length;
    meta.textContent = multiQuestionToggle.checked
      ? `${answers} answers`
      : `${answers} answers · ${timer}`;
    copy.append(title, meta);

    card.append(number, copy);
    card.addEventListener("click", () => switchQuestion(index));
    questionList.append(card);
  });

  syncModeUI();
}

function switchQuestion(index, { focus = false } = {}) {
  if (index === activeQuestionIndex || index < 0 || index >= draftQuestions.length) return;
  captureActiveQuestion();
  activeQuestionIndex = index;
  loadActiveQuestion();
  saveDraft();
  if (focus) focusQuestionInput();
}

function addQuestion() {
  if (draftQuestions.length >= MAX_QUESTIONS) return;
  captureActiveQuestion();
  draftQuestions.push(defaultQuestionDraft({ blank: true }));
  activeQuestionIndex = draftQuestions.length - 1;
  loadActiveQuestion();
  saveDraft();
  focusQuestionInput();
}

function removeActiveQuestion() {
  if (draftQuestions.length <= 1) return;
  draftQuestions.splice(activeQuestionIndex, 1);
  activeQuestionIndex = Math.min(activeQuestionIndex, draftQuestions.length - 1);
  loadActiveQuestion();
  saveDraft();
  focusQuestionInput();
}

async function importQuestionsFile(file) {
  if (!file) return;
  if (file.size > 256 * 1024) {
    showToast(toast, "Keep the JSON file under 256 KB.", 4200);
    return;
  }

  try {
    const payload = JSON.parse(await file.text());
    const imported = parseImportedQuestions(payload);
    if (
      draftQuestions.length > 1 &&
      !window.confirm("Replace the current question set with the imported questions?")
    ) {
      return;
    }
    const importedTitle = Array.isArray(payload)
      ? ""
      : String(payload?.title || "").trim().slice(0, 52);
    if (importedTitle) titleInput.value = importedTitle;
    setMode("poll");
    draftQuestions = imported;
    activeQuestionIndex = 0;
    multiQuestionToggle.checked = imported.length > 1;
    loadActiveQuestion();
    saveDraft();
    showToast(
      toast,
      `Imported ${imported.length} ${pluralize(imported.length, "question")}.`,
      3200,
    );
  } catch (error) {
    showToast(toast, error?.message || "Could not read that JSON file.", 5200);
  } finally {
    importQuestionsInput.value = "";
  }
}

function exportQuestionsFile() {
  captureActiveQuestion();
  const questions = draftQuestions.filter((question) => question.question.trim() && question.options.filter(Boolean).length >= 2);
  if (!questions.length) {
    showToast(toast, "Write at least one question with two answers first.", 3200);
    return;
  }
  const payload = {
    title: titleInput.value.trim() || "Room Check",
    questions: questions.map((question) => ({
      question: question.question.trim(),
      options: question.options.filter(Boolean),
      durationSec: question.durationSec,
      spinOnTie: question.spinOnTie !== false,
      allowCustom: question.allowCustom !== false,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${(payload.title || "room-check").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "room-check"}-questions.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(toast, `Exported ${questions.length} ${pluralize(questions.length, "question")}. Import it anywhere with Import JSON.`, 3200);
}

function updateQuestionCount() {
  questionCount.textContent = `${questionInput.value.length} / 160`;
}

function setTimerChoice(seconds) {
  const value = String(seconds);
  const input = $$('input[name="duration"]').find((radio) => radio.value === value);
  if (input) input.checked = true;
}

function readDuration() {
  const checked = $('input[name="duration"]:checked');
  return checked ? Number(checked.value) : 60;
}

function setSurveyTimerChoice(seconds) {
  const value = String(seconds);
  const input = $$('input[name="surveyDuration"]').find((radio) => radio.value === value);
  if (input) input.checked = true;
}

function readSurveyDuration() {
  const checked = $('input[name="surveyDuration"]:checked');
  return checked ? Number(checked.value) : 0;
}

function readMode() {
  const checked = $('input[name="mode"]:checked', setupForm);
  return checked?.value === "hands" ? "hands" : "poll";
}

function setMode(mode) {
  const input = $$('input[name="mode"]', setupForm).find((radio) => radio.value === mode);
  if (input) input.checked = true;
  syncModeUI();
}

function syncModeUI() {
  const mode = readMode();
  const hands = mode === "hands";
  const multi = !hands && multiQuestionToggle.checked;
  if (questionEditorNav) questionEditorNav.hidden = !multi;
  setupForm.dataset.mode = mode;
  $$(".poll-only", setupForm).forEach((element) => {
    element.hidden = hands;
  });
  sessionBuilder.hidden = !multi;
  questionEditorHead.hidden = !multi;
  questionTimerField.hidden = hands || multi;
  questionTieField.hidden = hands || multi;
  surveyTimerField.hidden = hands || !multi;
  modeHint.textContent = hands
    ? "The audience can raise and lower a hand from their phone. The count updates live on this screen."
    : multi
      ? "Build a run of poll questions. The host reveals each result and moves the room on."
      : "Ask one question, collect votes, then reveal the results.";
  startButtonLabel.textContent = hands
    ? "Open live hands"
    : multi
      ? "Start survey"
      : "Start question";
  setupSubmitNote.textContent = hands
    ? "The raised-hand button goes live instantly. Keep this tab projected."
    : multi
      ? "People answer each question in order. Counts update live."
      : "The QR code goes live instantly. Keep this tab projected.";
}

function removeOptionAt(index) {
  if (options.length <= 2 || index < 0 || index >= options.length) return;
  options.splice(index, 1);
  renderOptionEditor(Math.max(0, index - 1));
  if (draftQuestions[activeQuestionIndex]) {
    draftQuestions[activeQuestionIndex].options = options.map((option) => option.label);
  }
  updateQuestionBuilder();
  debounceSaveDraft();
  updateAddOptionState();
}

function renderOptionEditor(focusIndex = null) {
  optionEditor.replaceChildren();

  options.forEach((option, index) => {
    const row = document.createElement("div");
    row.className = "option-edit";
    row.dataset.color = OPTION_COLORS[index] || "lime";
    applyChoiceInk(row, row.dataset.color);

    const badge = document.createElement("span");
    badge.className = "option-letter";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = LETTERS[index] || String(index + 1);

    const input = document.createElement("input");
    input.className = "text-input";
    input.type = "text";
    input.maxLength = 52;
    input.value = option.label;
    input.placeholder = `Answer ${index + 1}`;
    input.autocomplete = "off";
    input.setAttribute("aria-label", `Answer ${index + 1}`);
    input.addEventListener("focus", () => {
      if (input.value) input.select();
    });
    input.addEventListener("input", () => {
      options[index].label = input.value;
      if (draftQuestions[activeQuestionIndex]) {
        draftQuestions[activeQuestionIndex].options = options.map((option) => option.label);
      }
      updateQuestionBuilder();
      debounceSaveDraft();
    });
    input.addEventListener("keydown", (event) => {
      const inputs = Array.from(optionEditor.querySelectorAll("input"));
      const currentIndex = inputs.indexOf(input);
      if (event.altKey && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        removeOptionAt(index);
        return;
      }
      if (event.key !== "Tab") return;
      if (event.shiftKey && currentIndex > 0) {
        event.preventDefault();
        const previous = inputs[currentIndex - 1];
        previous.focus();
        previous.select();
        return;
      }
      if (event.shiftKey || currentIndex !== inputs.length - 1) {
        if (!event.shiftKey && currentIndex < inputs.length - 1) {
          event.preventDefault();
          const next = inputs[currentIndex + 1];
          next.focus();
          next.select();
        }
        return;
      }
      event.preventDefault();
      if (isMultiQuestionMode()) {
        const target = activeQuestionIndex > 0 ? questionPrevButton : questionNextButton;
        if (target && !target.disabled && !target.hidden) target.focus();
      } else if (!addOptionButton.disabled) {
        addOptionButton.focus();
      }
    });

    const remove = document.createElement("button");
    remove.className = "remove-option";
    remove.type = "button";
    remove.tabIndex = -1;
    remove.disabled = options.length <= 2;
    remove.setAttribute("aria-label", `Remove answer ${index + 1}`);
    remove.setAttribute("aria-keyshortcuts", "Alt+Delete");
    remove.title = options.length <= 2 ? "Keep at least two answers" : "Remove answer (Alt+Delete)";
    remove.innerHTML =
      '<svg viewBox="0 0 20 20"><path d="M6 6l8 8M14 6l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path></svg>';
    remove.addEventListener("click", () => removeOptionAt(index));

    row.append(badge, input, remove);
    optionEditor.append(row);

    if (focusIndex === index) {
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    }
  });

  updateAddOptionState();
}

function updateAddOptionState() {
  addOptionButton.disabled = options.length >= MAX_OPTIONS;
}

function applyChoiceInk(element, colorKey) {
  const color =
    getComputedStyle(document.documentElement).getPropertyValue(`--data-${colorKey}`).trim() || "#ebc831";
  const ink = getComputedStyle(document.documentElement).getPropertyValue("--color-ink").trim() || "#1d3b32";
  const paper = getComputedStyle(document.documentElement).getPropertyValue("--color-paper").trim() || "#f6ecd7";
  element.style.setProperty(
    "--accent-ink",
    contrastRatio(color, ink) >= contrastRatio(color, paper) ? ink : paper,
  );
}

function refreshChoiceInks() {
  for (const row of document.querySelectorAll(".option-edit")) {
    applyChoiceInk(row, row.dataset.color || "lime");
  }
  for (const item of document.querySelectorAll(".wheel-legend-item")) {
    applyChoiceInk(item, item.dataset.color || "lime");
  }
}

document.addEventListener("roomcheck:theme", refreshChoiceInks);

function populateSetup(draft) {
  const source = draft && typeof draft === "object" ? draft : null;
  const chosen = source || loadDraft();
  titleInput.value = chosen?.title || "Room Check";
  draftQuestions = normalizeQuestionDrafts(chosen?.questions, chosen);
  activeQuestionIndex = Math.min(
    Math.max(Number(chosen?.activeIndex) || 0, 0),
    draftQuestions.length - 1,
  );
  const multi = typeof chosen?.multi === "boolean" ? chosen.multi : draftQuestions.length > 1;
  multiQuestionToggle.checked = multi;
  allowCustomInput.checked = chosen?.allowCustom !== false;
  setSurveyTimerChoice(Number(chosen?.surveyDurationSec) || 0);
  setMode(chosen?.mode === "hands" ? "hands" : "poll");
  loadActiveQuestion();
  const draftJoinUrl = typeof chosen?.joinUrl === "string" ? chosen.joinUrl.trim() : "";
  const configJoinUrl = config?.joinUrl || "";
  const canRestoreJoinUrl = Boolean(
    draftJoinUrl && configJoinUrl && chosen?.joinUrlConfig === configJoinUrl,
  );
  applyJoinUrl(canRestoreJoinUrl ? draftJoinUrl : (configJoinUrl || joinUrl), { silent: true });
  saveDraft();
}

function populateSetupFromRound(round) {
  titleInput.value = round.title || "Room Check";
  draftQuestions = [
    normalizeQuestionDraft({
      question: round.question || "",
      options: Array.isArray(round.options) ? round.options.map((option) => option.label) : [],
      durationSec: round.durationSec ?? 60,
      spinOnTie: round.spinOnTie !== false,
      allowCustom: round.allowCustom !== false,
    }),
  ];
  activeQuestionIndex = 0;
  multiQuestionToggle.checked = false;
  allowCustomInput.checked = round.allowCustom !== false;
  setSurveyTimerChoice(0);
  setMode(round.mode === "hands" ? "hands" : "poll");
  loadActiveQuestion();
  applyJoinUrl(joinUrl, { silent: true });
  saveDraft();
}

function isValidJoinUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function qrImageUrl(value) {
  return `/api/qr?data=${encodeURIComponent(value)}`;
}

function applyJoinUrl(value, { silent = false } = {}) {
  const next = String(value || "").trim();
  if (!isValidJoinUrl(next)) {
    if (!silent) showToast(toast, "Use a full link starting with http:// or https://.", 3500);
    return false;
  }

  joinUrl = next;
  const label = joinUrl.replace(/^https?:\/\//, "");
  setupUrl.textContent = label;
  stageUrl.textContent = label;
  surveyUrl.textContent = label;
  if (surveyQr.src !== new URL(qrImageUrl(joinUrl), location.href).href) {
    surveyQr.src = qrImageUrl(joinUrl);
  }
  if (setupQr.src !== new URL(qrImageUrl(joinUrl), location.href).href) {
    setupQr.src = qrImageUrl(joinUrl);
  }
  if (stageQr.src !== new URL(qrImageUrl(joinUrl), location.href).href) {
    stageQr.src = qrImageUrl(joinUrl);
  }
  saveDraft();
  return true;
}

function scheduleJoinUrlUpdate() {
  clearTimeout(qrTimer);
  qrTimer = setTimeout(() => {
    const value = joinUrlInput.value.trim();
    if (isValidJoinUrl(value)) applyJoinUrl(value, { silent: true });
  }, 280);
}

function updateJoinUrlNote(isPublic) {
  const note = $("#qr-mode-note");
  const hint = $("#join-url-hint");
  if (isPublic) {
    note.textContent = "Public link — phones can join from any network.";
    hint.textContent = "This is a public link. It works without shared Wi-Fi.";
  } else {
    note.textContent = "Best for a room on the same Wi-Fi.";
    hint.innerHTML =
      "Phones must be on the same Wi-Fi as this laptop. For a public link, stop this and run <code>npm run share</code>.";
  }
}

async function loadConfig() {
  try {
    config = await api("/api/config");
  } catch {
    config = null;
  }
  const initial = chooseInitialJoinUrl({
    hostname: location.hostname,
    origin: location.origin,
    config,
  });
  joinUrlInput.value = initial;
  applyJoinUrl(initial, { silent: true });
  updateJoinUrlNote(Boolean(config?.publicUrl));
}

function showStage(round) {
  const isHands = round.mode === "hands";
  const handsClosed = isHands && round.status === "closed";
  const isNewRound = renderedOpenRoundId !== round.id;

  if (isNewRound) {
    renderedOpenRoundId = round.id;
    renderedResultsSignature = null;
    wheel.hide();
    stageQuestion.textContent = round.question;
    stageQuestion.classList.toggle("is-long", round.question.length > 68 && round.question.length <= 112);
    stageQuestion.classList.toggle("is-very-long", round.question.length > 112);
    stageTitle.textContent = round.title || "Room Check";
    const progress = sessionProgressText(roundState?.session);
    stageProgress.hidden = !progress;
    stageProgress.textContent = progress;
    if (joinUrl) {
      stageQr.src = qrImageUrl(joinUrl);
      stageUrl.textContent = joinUrl.replace(/^https?:\/\//, "");
    }
  }

  const progress = sessionProgressText(roundState?.session);
  stageProgress.hidden = !progress;
  stageProgress.textContent = progress;
  const customOptions = round.customOptions || [];
  stageCustomOptions.hidden = customOptions.length === 0;
  stageCustomOptions.textContent = customOptions.length
    ? `Added: ${customOptions.map((option) => option.label).join(", ")}`
    : "";
  openStage.classList.toggle("is-hands", isHands);
  openStage.classList.toggle("is-closed", handsClosed);
  stageLiveLabel.textContent = isHands ? (handsClosed ? "Hands closed" : "Hands live") : "Voting live";
  stageLiveLabel.parentElement.classList.toggle("live-chip--warm", handsClosed);
  handsGlyph.hidden = !isHands;
  timerDial.hidden = isHands;
  stageShortcuts.hidden = isHands;

  if (isHands) {
    stageLede.textContent = handsClosed
      ? "Hands are down. This is the final count."
      : "Scan the code. Raise a hand. Put it down anytime.";
    stageStatLabel.textContent = handsClosed ? "hands raised" : "hands up";
    stageChoiceCount.textContent = handsClosed ? "Final count" : "Live count";
    stageDetailNote.textContent = handsClosed ? "round closed" : "updates instantly";
    stageVoteCount.textContent = formatVoteCount(round.raisedCount);
    const label = revealButton.querySelector("span");
    if (label) label.textContent = "Done — hands down";
    revealButton.hidden = handsClosed;
    $("#cancel-round-button").textContent = handsClosed ? "New question" : "Start over";
  } else {
    const accent = document.createElement("span");
    accent.textContent = "No overthinking.";
    stageLede.replaceChildren(document.createTextNode("Scan the code. Pick an answer. "), accent);
    stageStatLabel.textContent = "votes in";
    stageChoiceCount.textContent = `${round.options.length} ${pluralize(round.options.length, "answer")}`;
    stageDetailNote.textContent = "on every phone";
    stageVoteCount.textContent = formatVoteCount(round.totalVotes);
    const label = revealButton.querySelector("span");
    if (label) label.textContent = "Done — reveal results";
    revealButton.hidden = false;
    $("#cancel-round-button").textContent = "Start over";
  }

  setView("open");
  if (!isHands) updateTimer(round);
}

function buildHostResults(round) {
  const results = round.results;
  if (!results) return;

  const tieBreak = round.tieBreak;
  const wheelWinnerId = tieBreak?.status === "done" ? tieBreak.winnerOptionId : null;
  const displayWinners = wheelWinnerId ? [wheelWinnerId] : results.winners;

  $("#results-vote-total").textContent = formatVoteCount(results.total);
  $("#results-question").textContent = round.question;
  $("#results-reason").textContent =
    round.revealReason === "timer" ? "Revealed by timer" : "Revealed by host";

  const bars = $("#host-result-bars");
  bars.replaceChildren();
  bars.classList.toggle("is-many", results.options.length > 4);

  let ordered = [...results.options].sort((a, b) => b.count - a.count);
  if (wheelWinnerId) {
    ordered = [
      ...ordered.filter((option) => option.optionId === wheelWinnerId),
      ...ordered.filter((option) => option.optionId !== wheelWinnerId),
    ];
  }

  ordered.forEach((option, index) => {
    const row = document.createElement("div");
    row.className = "host-result";
    row.dataset.color = option.color || "lime";
    row.style.setProperty("--i", String(index));
    if (displayWinners.includes(option.optionId)) row.classList.add("is-winner");

    const top = document.createElement("div");
    top.className = "host-result-top";

    const rank = document.createElement("span");
    rank.className = "result-rank";
    rank.textContent = String(index + 1).padStart(2, "0");

    const label = document.createElement("span");
    label.className = "result-label";
    label.textContent = option.label;

    const percent = document.createElement("span");
    percent.className = "result-percent";
    percent.textContent = `${option.percent}%`;

    const count = document.createElement("span");
    count.className = "result-count";
    count.textContent = `${formatVoteCount(option.count)} ${pluralize(option.count, "vote")}`;

    const track = document.createElement("div");
    track.className = "host-result-track";
    const fill = document.createElement("span");
    fill.className = "host-result-fill";
    track.append(fill);

    top.append(rank, label, percent, count);
    row.append(top, track);
    bars.append(row);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        row.style.setProperty("--bar-width", `${option.percent}%`);
      });
    });
  });

  const note = $("#winner-note-text");
  const tieNote = $("#results-tie");
  tieNote.hidden = true;

  if (!results.total) {
    note.textContent = "Silence. The room declined to participate.";
  } else if (wheelWinnerId) {
    const winner = results.options.find((option) => option.optionId === wheelWinnerId);
    const tiedLabels = results.winners
      .map((optionId) => results.options.find((option) => option.optionId === optionId)?.label)
      .filter(Boolean);
    tieNote.textContent = `The wheel broke the tie: ${winner?.label || "One answer"} wins.`;
    tieNote.hidden = false;
    note.textContent = `The wheel picked “${winner?.label || "one answer"}” from ${formatList(tiedLabels)}.`;
  } else if (results.winners.length === 1) {
    const winner = results.options.find((option) => option.optionId === results.winners[0]);
    note.textContent = `“${winner?.label || "That one"}” takes it with ${winner?.percent || 0}% of the room.`;
  } else {
    const labels = results.winners
      .map((optionId) => results.options.find((option) => option.optionId === optionId)?.label)
      .filter(Boolean);
    const topCount = results.options.find((option) => results.winners.includes(option.optionId))?.count || 0;
    tieNote.textContent = `The room is in a tie: ${formatList(labels)}.`;
    tieNote.hidden = false;
    note.textContent = `No single favorite — ${labels.length} answers tied with ${formatVoteCount(topCount)} ${pluralize(topCount, "vote")} each.`;
  }
}

function updateSessionControls(round) {
  const session = roundState?.session;
  const multi = Boolean(session && session.total > 1);
  nextQuestionButton.hidden = !multi;
  againButton.hidden = multi;
  newQuestionButton.hidden = multi;

  if (!multi) {
    resultsEyebrowHost.textContent = "That’s a wrap";
    return;
  }

  const last = session.index >= session.total;
  resultsEyebrowHost.textContent = last
    ? "Final question · that’s a wrap"
    : `Question ${session.index} of ${session.total}`;
  nextQuestionButton.textContent = last ? "Finish session" : "Next question";
  nextQuestionButton.dataset.finish = last ? "1" : "0";
  nextQuestionButton.disabled = Boolean(round.tieBreak && round.tieBreak.status !== "done");
}

function showResults(round) {
  setView("results");
  const tieBreak = round.tieBreak;
  const signature = [
    round.id,
    round.revealedAt || "",
    tieBreak?.status || "none",
    tieBreak?.winnerOptionId || "",
  ].join(":");

  if (renderedResultsSignature !== signature) {
    renderedResultsSignature = signature;
    buildHostResults(round);
  }

  updateSessionControls(round);

  if (tieBreak && tieBreak.status !== "done") {
    wheel.show(round);
  } else {
    wheel.hide();
  }
}

let lastStateRev = 0;
let hostProfile = null;
let hostProfileDialog = null;

function renderHostProfileChip() {
  if (!hostProfileButton) return;
  hostProfileChipAvatar.textContent = hostProfile?.avatar || "🎤";
  hostProfileChipName.textContent = hostProfile?.name || "Presenter";
  hostProfileButton.setAttribute(
    "aria-label",
    hostProfile ? `Edit presenter profile for ${hostProfile.name}` : "Set up presenter profile",
  );
}

function applyState(state, rev = 0) {
  const incomingRev = Number(rev) || 0;
  if (incomingRev && incomingRev <= lastStateRev) return;
  if (incomingRev) lastStateRev = incomingRev;
  if (!document.body.classList.contains("customizer-open")) applyTheme(state?.theme);
  if (state?.hostProfile) hostProfile = state.hostProfile;
  renderHostProfileChip();
  const presentationLive = state?.presentation?.status === "live";
  const interactionVisible = state?.interaction
    ? Boolean(state.interaction.active)
    : Boolean(state?.round?.status === "open" || state?.survey?.status === "open");
  endPresentationButton.hidden = !presentationLive;
  endSessionButton.hidden = false;
  endSessionButton.textContent = presentationLive && interactionVisible ? "End interaction" : "End session";
  hostLink.get()?.syncServerTime(state);

  if (state.survey) {
    wheel.hide();
    sessionEndedNotice.hidden = true;
    roundState = state;
    if (
      currentView === "surveyResults" &&
      state.survey.status === "closed" &&
      state.survey.results
    ) {
      surveyView.showResults(surveyView.currentIndex());
    } else {
      surveyView.show(state.survey);
    }
    return;
  }

  const round = state.round;
  const previousStatus = roundState?.round?.status || null;
  const previousTieStatus = roundState?.round?.tieBreak?.status || null;
  const previousSession = roundState?.session || lastSession;
  if (state.session) lastSession = state.session;

  if (!round) {
    const hadRound = Boolean(roundState?.round);
    const wasMultiSession = (previousSession?.total || 0) > 1;
    roundState = state;

    if (state.closed) {
      roundState = state;
      sessionEndedNotice.hidden = false;
      wheel.hide();
      populateSetup();
      setView("setup");
      return;
    }
    sessionEndedNotice.hidden = true;

    wheel.hide();

    if (
      currentView === "boot" ||
      currentView === "survey" ||
      currentView === "surveyResults" ||
      hadRound
    ) {
      if (wasMultiSession) {
        populateSetup();
      } else if (lastRound && lastRound.mode !== "hands") {
        populateSetupFromRound(lastRound);
      } else {
        populateSetup();
      }
      setView("setup");
    }
    return;
  }

  if (round.mode === "hands") {
    wheel.hide();
    sessionEndedNotice.hidden = true;
    roundState = state;
    lastRound = round;
    showStage(round);
    return;
  }

  const isNewReveal = round.status === "revealed" && previousStatus === "open";

  if (round.status === "open") {
    wheel.hide();
    sessionEndedNotice.hidden = true;
    roundState = state;
    lastRound = round;
    showStage(round);
    return;
  }

  sessionEndedNotice.hidden = true;
  roundState = state;
  lastRound = round;
  showResults(round);

  const justResolvedTie = round.tieBreak?.status === "done" && previousTieStatus && previousTieStatus !== "done";
  const canCelebrate = isNewReveal
    ? !round.tieBreak || round.tieBreak.status === "done"
    : justResolvedTie;

  if (canCelebrate && celebratedRoundId !== round.id) {
    celebratedRoundId = round.id;
    launchConfetti(confettiCanvas);
  }
}

function startClock() {
  stopClock();
  clockTimer = setInterval(() => {
    if (roundState?.survey) {
      surveyView.updateTimer(roundState.survey);
      return;
    }
    if (roundState?.round?.status === "open" && roundState?.round?.mode !== "hands") {
      updateTimer(roundState.round);
    }
  }, 250);
}

function stopClock() {
  clearInterval(clockTimer);
  clockTimer = null;
}

function updateTimer(round) {
  if (!round || round.mode === "hands" || round.status !== "open") return;
  timerDial.hidden = false;

  if (!round.endsAt || round.durationSec <= 0) {
    timerDial.classList.add("is-manual");
    timerDial.classList.remove("is-urgent");
    timerValue.textContent = "OPEN";
    timerLabel.textContent = "host closes";
    timerRingValue.style.strokeDashoffset = "0";
    return;
  }

  const remaining = Math.max(0, round.endsAt - hostLink.get().serverNow());
  const total = Math.max(1, round.durationSec * 1000);
  const fraction = Math.min(1, remaining / total);
  timerDial.classList.remove("is-manual");
  timerDial.classList.toggle("is-urgent", remaining <= 10_000);
  timerValue.textContent = formatClock(remaining);
  timerLabel.textContent = remaining > 0 ? "left" : "revealing";
  timerRingValue.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - fraction));
}

function setActionBusy(button, busy, busyText = "Working…") {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.querySelector("span")?.textContent || button.textContent;
    const label = button.querySelector("span");
    if (label) label.textContent = busyText;
    else button.textContent = busyText;
    button.disabled = true;
  } else {
    const label = button.querySelector("span");
    const original = button.dataset.originalText;
    if (label && original) label.textContent = original;
    else if (original) button.textContent = original;
    button.disabled = false;
  }
}

async function closeHands() {
  if (actionInFlight || roundState?.round?.mode !== "hands" || roundState?.round?.status !== "open") return;
  actionInFlight = true;
  setActionBusy(revealButton, true, "Closing…");
  try {
    const result = await api("/api/host/hands/close", { method: "POST", body: {} });
    applyState(result.state, result.rev);
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(revealButton, false);
  }
}

async function revealResults() {
  if (roundState?.round?.mode === "hands") {
    await closeHands();
    return;
  }
  if (actionInFlight || roundState?.round?.status !== "open") return;
  actionInFlight = true;
  setActionBusy(revealButton, true, "Revealing…");
  try {
    const result = await api("/api/host/reveal", { method: "POST", body: {} });
    applyState(result.state, result.rev);
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(revealButton, false);
  }
}

function prepareQuestionForStart(index) {
  const question = draftQuestions[index];
  const prompt = question?.question?.trim() || "";
  const labels = (question?.options || []).map((label) => label.trim()).filter(Boolean);

  if (!prompt) {
    switchQuestion(index);
    showToast(toast, `Question ${index + 1} needs a prompt.`, 3500);
    questionInput.focus();
    return null;
  }

  if (labels.length < 2) {
    switchQuestion(index);
    showToast(toast, `Question ${index + 1} needs at least two answers.`, 3500);
    return null;
  }

  const unique = new Set(labels.map((label) => label.toLocaleLowerCase()));
  if (unique.size !== labels.length) {
    switchQuestion(index);
    showToast(toast, `Question ${index + 1}: each answer needs to be different.`, 3500);
    return null;
  }

  return {
    question: prompt,
    options: labels,
    durationSec: Number(question.durationSec) || 0,
    spinOnTie: question.spinOnTie !== false,
    allowCustom: question.allowCustom !== false,
  };
}

async function startRound(event) {
  event.preventDefault();
  if (actionInFlight) return;

  captureActiveQuestion();
  const mode = readMode();
  const multi = mode === "poll" && multiQuestionToggle.checked;
  const prepared = [];

  if (mode === "poll") {
    const indexes = multi
      ? draftQuestions.map((_, index) => index)
      : [activeQuestionIndex];
    for (const index of indexes) {
      const question = prepareQuestionForStart(index);
      if (!question) return;
      prepared.push(question);
    }
  } else if (!questionInput.value.trim()) {
    showToast(toast, "Write a question for the room.", 3500);
    questionInput.focus();
    return;
  }

  const enteredJoinUrl = joinUrlInput.value.trim();
  if (!isValidJoinUrl(enteredJoinUrl)) {
    showToast(toast, "Use a valid audience link starting with http:// or https://.", 4000);
    joinUrlInput.focus();
    return;
  }
  applyJoinUrl(enteredJoinUrl, { silent: true });
  saveDraft();

  const button = $("#start-button");
  actionInFlight = true;
  setActionBusy(button, true, mode === "poll" && multi ? "Starting…" : "Opening…");

  try {
    const title = titleInput.value.trim();
    const result =
      mode === "poll" && multi
        ? await api("/api/host/survey/start", {
            method: "POST",
            body: {
              title,
              questions: prepared,
              durationSec: readSurveyDuration(),
              allowCustom: allowCustomInput.checked,
            },
          })
        : await api("/api/host/open", {
            method: "POST",
            body:
              mode === "poll"
                ? {
                    mode: "poll",
                    title,
                    ...prepared[0],
                    allowCustom: allowCustomInput.checked,
                  }
                : {
                    mode: "hands",
                    title,
                    question: questionInput.value.trim(),
                    options: [],
                    durationSec: 0,
                    spinOnTie: false,
                  },
          });
    applyState(result.state, result.rev);
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(button, false);
  }
}

async function resetToSetup() {
  if (actionInFlight) return;
  actionInFlight = true;
  try {
    const result = await api("/api/host/reset", { method: "POST", body: {} });
    applyState(result.state, result.rev);
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
  }
}

function askReset() {
  const hands = roundState?.round?.mode === "hands";
  const multi = (roundState?.session?.total || 0) > 1;
  const message = hands
    ? "Close the live-hands round and start over? The raised-hand count will be discarded."
    : multi
      ? "Close this multi-question session and start over? The current question’s votes will be discarded."
      : "Close this round and start over? Any votes in this round will be discarded.";
  if (!window.confirm(message)) return;
  resetToSetup();
}

async function playAgain() {
  if (actionInFlight || !lastRound) return;
  actionInFlight = true;
  const button = $("#again-button");
  setActionBusy(button, true, "Reopening…");

  try {
    const result = await api("/api/host/open", {
      method: "POST",
      body: {
        title: lastRound.title,
        question: lastRound.question,
        options: lastRound.options.map((option) => option.label),
        durationSec: lastRound.durationSec,
        spinOnTie: lastRound.spinOnTie !== false,
        allowCustom: lastRound.allowCustom !== false,
        mode: "poll",
      },
    });
    applyState(result.state, result.rev);
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(button, false);
  }
}

async function newQuestion() {
  if (actionInFlight) return;
  if (lastRound) {
    populateSetupFromRound(lastRound);
  }
  actionInFlight = true;
  try {
    const result = await api("/api/host/reset", { method: "POST", body: {} });
    applyState(result.state, result.rev);
    questionInput.focus();
    questionInput.select();
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
  }
}

async function startNewSession() {
  if (actionInFlight) return;
  actionInFlight = true;
  setActionBusy(startNewSessionButton, true, "Starting…");
  try {
    const result = await api("/api/host/reset", { method: "POST", body: {} });
    applyState(result.state, result.rev);
    questionInput.focus();
    questionInput.select();
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(startNewSessionButton, false);
  }
}

async function finishSurvey() {
  if (actionInFlight || !roundState?.survey || roundState.survey.status !== "open") return;
  if (!window.confirm("Finish the survey? The audience will see the results on /join.")) return;
  actionInFlight = true;
  setActionBusy(surveyFinishButton, true, "Finishing…");
  try {
    const result = await api("/api/host/survey/close", { method: "POST", body: {} });
    applyState(result.state, result.rev);
    showToast(
      toast,
      "Survey closed. Results are live on /join; the deck is still live.",
      4200,
    );
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(surveyFinishButton, false);
  }
}

async function surveyBackToSetup() {
  if (actionInFlight) return;
  const survey = roundState?.survey;
  if (survey?.status === "open" && !window.confirm("Close this survey and discard the responses?")) {
    return;
  }
  if (survey?.status === "closed" && !window.confirm("Leave these results? They will be cleared.")) {
    return;
  }
  await resetToSetup();
}

async function nextSessionQuestion() {
  if (actionInFlight) return;
  const session = roundState?.session;
  if (!session || session.total < 2) return;

  const last = session.index >= session.total;
  if (last) {
    if (
      !window.confirm(
        "Finish the session? The audience will see the thank-you screen with the GitHub link.",
      )
    ) {
      return;
    }
  }

  actionInFlight = true;
  setActionBusy(nextQuestionButton, true, last ? "Finishing…" : "Opening…");
  try {
    if (last) {
      await api("/api/host/end-room", { method: "POST", body: {} });
      allowUnload = true;
      location.href = "/thanks-host";
    } else {
      const result = await api("/api/host/session/next", { method: "POST", body: {} });
      applyState(result.state, result.rev);
    }
  } catch (error) {
    handleActionError(error);
  } finally {
    actionInFlight = false;
    setActionBusy(nextQuestionButton, false);
    if (roundState?.round) updateSessionControls(roundState.round);
  }
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    return;
  }
  document.documentElement.requestFullscreen().catch(() => {
    showToast(toast, "Your browser blocked full screen. Try F11 instead.", 3500);
  });
}

async function enterConsole() {
  const stateResponse = await api("/api/host/state");
  loginView.hidden = true;
  hostApp.hidden = false;
  await loadConfig();
  hostLink.connect();
  applyState(stateResponse.state, stateResponse.rev);
  updateNoticeView.load();
  startClock();
  if (nextPath) {
    location.replace(nextPath);
    return;
  }
  if (new URLSearchParams(location.search).get("customize") === "1" && currentView === "setup") {
    openCustomizer();
  } else if (currentView === "setup") {
    questionInput.focus();
  }
}

async function init() {
  await loadTheme();
  let auth;
  try {
    auth = await api("/api/host/me");
  } catch {
    authView.show("login", "Could not reach the server. Refresh this page to try again.");
    return;
  }

  if (auth.authed) {
    try {
      await enterConsole();
      return;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        authView.show("login");
        return;
      }
      authView.show("login", "Could not load interactions. Refresh to try again.");
      return;
    }
  }

  authView.show(auth.configured ? "login" : "setup");
}

initCustomizer();

updateNoticeView.bindDismiss();

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!passwordInput.value) {
    loginError.textContent = "Enter the host password.";
    loginError.hidden = false;
    return;
  }

  loginSubmit.disabled = true;
  const original = loginSubmit.textContent;
  loginSubmit.textContent = "Checking…";
  loginError.hidden = true;

  try {
    await api("/api/host/login", {
      method: "POST",
      body: { password: passwordInput.value },
    });
    loginSubmit.textContent = "Welcome in…";
    await enterConsole();
  } catch (error) {
    if (error.code === "setup_required") {
      authView.show("setup", "This host needs a password first. Find the setup code in your terminal.");
    } else if (error.code === "already_configured") {
      authView.show("login", "The host password is already configured.");
    } else {
      loginError.textContent = error.message || "That password is not right.";
      loginError.hidden = false;
      passwordInput.select();
    }
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.textContent = original;
  }
});

passwordInput.addEventListener("input", () => {
  loginError.hidden = true;
});

setupCodeInput.addEventListener("input", () => {
  authSetupError.hidden = true;
  const clean = setupCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  setupCodeInput.value = clean.length > 4 ? clean.slice(0, 4) + "-" + clean.slice(4) : clean;
});

newPasswordInput.addEventListener("input", () => {
  authSetupError.hidden = true;
});

confirmPasswordInput.addEventListener("input", () => {
  authSetupError.hidden = true;
});

authSetupForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!setupCodeInput.value.trim()) {
    authSetupError.textContent = "Enter the setup code from the terminal.";
    authSetupError.hidden = false;
    setupCodeInput.focus();
    return;
  }
  if (newPasswordInput.value.trim().length < 8) {
    authSetupError.textContent = "Use at least 8 characters for the password.";
    authSetupError.hidden = false;
    newPasswordInput.focus();
    return;
  }
  if (newPasswordInput.value !== confirmPasswordInput.value) {
    authSetupError.textContent = "The two passwords don’t match.";
    authSetupError.hidden = false;
    confirmPasswordInput.focus();
    return;
  }

  authSetupSubmit.disabled = true;
  const original = authSetupSubmit.textContent;
  authSetupSubmit.textContent = "Creating password…";
  authSetupError.hidden = true;

  try {
    await api("/api/host/setup", {
      method: "POST",
      body: {
        setupCode: setupCodeInput.value,
        password: newPasswordInput.value,
      },
    });
    hostLink.close();
    await enterConsole();
  } catch (error) {
    if (error.code === "already_configured") {
      authView.show("login", "The host password is already set. Enter it to continue.");
    } else {
      authSetupError.textContent = error.message || "Could not create the password. Try again.";
      authSetupError.hidden = false;
    }
  } finally {
    authSetupSubmit.disabled = false;
    authSetupSubmit.textContent = original;
  }
});

setupForm.addEventListener("submit", startRound);
questionInput.addEventListener("focus", () => {
  if (questionInput.value) questionInput.select();
});
questionInput.addEventListener("input", () => {
  updateQuestionCount();
  if (draftQuestions[activeQuestionIndex]) {
    draftQuestions[activeQuestionIndex].question = questionInput.value;
  }
  updateQuestionBuilder();
  debounceSaveDraft();
});
titleInput.addEventListener("input", debounceSaveDraft);
spinOnTieInput.addEventListener("change", () => {
  if (draftQuestions[activeQuestionIndex]) {
    draftQuestions[activeQuestionIndex].spinOnTie = spinOnTieInput.checked;
  }
  debounceSaveDraft();
});

allowCustomInput.addEventListener("change", debounceSaveDraft);

$("#timer-choices").addEventListener("change", () => {
  if (draftQuestions[activeQuestionIndex]) {
    draftQuestions[activeQuestionIndex].durationSec = readDuration();
  }
  updateQuestionBuilder();
  debounceSaveDraft();
});

surveyTimerChoices.addEventListener("change", () => {
  debounceSaveDraft();
});

modeChoices.addEventListener("change", () => {
  syncModeUI();
  debounceSaveDraft();
});

multiQuestionToggle.addEventListener("change", () => {
  if (!multiQuestionToggle.checked) {
    captureActiveQuestion();
    if (activeQuestionIndex !== 0) {
      activeQuestionIndex = 0;
      loadActiveQuestion();
    }
  }
  updateQuestionBuilder();
  saveDraft();
});

importQuestionsInput.addEventListener("change", () => {
  importQuestionsFile(importQuestionsInput.files?.[0]);
});
exportQuestionsButton.addEventListener("click", exportQuestionsFile);

addOptionButton.addEventListener("click", () => {
  if (options.length >= MAX_OPTIONS) return;
  options.push({ label: "" });
  renderOptionEditor(options.length - 1);
  if (draftQuestions[activeQuestionIndex]) {
    draftQuestions[activeQuestionIndex].options = options.map((option) => option.label);
  }
  updateQuestionBuilder();
  debounceSaveDraft();
});

addQuestionButton.addEventListener("click", addQuestion);
removeQuestionButton.addEventListener("click", removeActiveQuestion);
questionPrevButton.addEventListener("click", () => {
  switchQuestion(activeQuestionIndex - 1, { focus: true });
});
questionNextButton.addEventListener("click", () => {
  if (activeQuestionIndex < draftQuestions.length - 1) {
    switchQuestion(activeQuestionIndex + 1, { focus: true });
  } else {
    addQuestion();
  }
});
function moveQuestionAction(event) {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const buttons = [questionPrevButton, questionNextButton, removeQuestionButton].filter(
    (button) => button && !button.hidden && !button.disabled,
  );
  if (!buttons.length) return;
  const current = buttons.indexOf(document.activeElement);
  if (current === -1) return;
  let next = current;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
    next = Math.min(buttons.length - 1, current + 1);
  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
    next = Math.max(0, current - 1);
  } else if (event.key === "Home") {
    next = 0;
  } else if (event.key === "End") {
    next = buttons.length - 1;
  } else {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  buttons[next].focus();
}

for (const button of [questionPrevButton, questionNextButton, removeQuestionButton]) {
  button?.addEventListener("keydown", moveQuestionAction);
}

joinUrlInput.addEventListener("input", scheduleJoinUrlUpdate);
joinUrlInput.addEventListener("blur", () => {
  const value = joinUrlInput.value.trim();
  if (isValidJoinUrl(value)) {
    applyJoinUrl(value, { silent: true });
  }
});

$("#copy-link-button").addEventListener("click", async () => {
  const value = joinUrlInput.value.trim() || joinUrl;
  if (!isValidJoinUrl(value)) {
    showToast(toast, "Add a valid link first.", 2500);
    return;
  }
  const copied = await copyText(value);
  showToast(toast, copied ? "Audience link copied." : "Could not copy — select the link instead.", 2600);
});

revealButton.addEventListener("click", revealResults);
wheelSpinButton.addEventListener("click", wheel.spin);
wheelOverlay.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && wheel.isOpen() && !wheel.isBusy()) {
    event.preventDefault();
    wheel.hide();
  }
  if (event.key !== "Tab" || !wheel.isOpen()) return;
  const focusable = Array.from(
    wheelOverlay.querySelectorAll("button:not(:disabled), [href], input:not(:disabled)"),
  ).filter((element) => element.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
$("#cancel-round-button").addEventListener("click", askReset);
againButton.addEventListener("click", playAgain);
startNewSessionButton.addEventListener("click", startNewSession);
newQuestionButton.addEventListener("click", newQuestion);
nextQuestionButton.addEventListener("click", nextSessionQuestion);
surveyFinishButton.addEventListener("click", finishSurvey);
surveyBackButton.addEventListener("click", surveyBackToSetup);
surveyResultsButton.addEventListener("click", () => {
  surveyView.resetResults();
  surveyView.showResults(0);
});
surveyResultsPrev.addEventListener("click", () => {
  surveyView.previousResult();
});
surveyResultsNext.addEventListener("click", () => {
  surveyView.nextResult();
});
surveyResultsBack.addEventListener("click", () => {
  if (roundState?.survey) surveyView.show(roundState.survey);
});
fullscreenButton.addEventListener("click", toggleFullscreen);

$("#lock-button").addEventListener("click", async () => {
  try {
    await api("/api/host/logout", { method: "POST", body: {} });
  } catch {
    // Lock the UI regardless.
  }
  allowUnload = true;
  hostLink.close();
  stopClock();
  hostLink.stopPolling();
  location.reload();
});

async function endPresentationFromHost() {
  if (!roundState?.presentation || roundState.presentation.status !== "live") return;
  if (!window.confirm("End the presentation and show the thank-you screen?")) return;
  endPresentationButton.disabled = true;
  try {
    await api("/api/host/presentation/close", { method: "POST", body: {} });
    allowUnload = true;
    location.href = "/thanks-host";
  } catch (error) {
    handleActionError(error);
    endPresentationButton.disabled = false;
  }
}

endPresentationButton.addEventListener("click", endPresentationFromHost);

endSessionButton.addEventListener("click", async () => {
  const liveInteraction =
    roundState?.presentation?.status === "live" &&
    Boolean(roundState?.round?.status === "open" || roundState?.survey?.status === "open");
  const liveSurvey =
    roundState?.presentation?.status === "live" && roundState?.survey?.status === "open";
  if (
    !window.confirm(
      liveSurvey
        ? "End the interaction? The survey closes and the audience sees the results on /join."
        : liveInteraction
          ? "End the interaction? The audience will return to the presentation screen."
          : "End the session? The audience will see a thank-you screen with the GitHub link.",
    )
  ) {
    return;
  }
  endSessionButton.disabled = true;
  try {
    if (liveSurvey) {
      const result = await api("/api/host/survey/close", { method: "POST", body: {} });
      applyState(result.state, result.rev);
      showToast(toast, "Survey closed. Results are ready.", 3200);
    } else if (liveInteraction) {
      const result = await api("/api/presentation/interaction/end", {
        method: "POST",
        body: {},
      });
      applyState(result.state, result.rev);
      showToast(toast, "Interaction ended. The presentation is still live.", 3200);
    } else {
      await api("/api/host/end-room", { method: "POST", body: {} });
      allowUnload = true;
      location.href = "/thanks-host";
    }
  } catch (error) {
    handleActionError(error);
  } finally {
    endSessionButton.disabled = false;
  }
});



document.addEventListener("keydown", (event) => {
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target?.isContentEditable
  ) {
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key.toLowerCase() === "f") {
    event.preventDefault();
    toggleFullscreen();
  }

  if (event.key.toLowerCase() === "r" && currentView === "open") {
    if (roundState?.round?.mode === "poll") {
      event.preventDefault();
      revealResults();
    }
  }
});

document.addEventListener("fullscreenchange", () => {
  const isFull = Boolean(document.fullscreenElement);
  fullscreenButton.setAttribute("aria-label", isFull ? "Exit full screen" : "Enter full screen");
});

window.addEventListener("beforeunload", (event) => {
  hostLink.close();
  stopClock();
  hostLink.stopPolling();
  clearTimeout(qrTimer);
  clearTimeout(saveDraftTimer);
  const liveRound = roundState?.round?.status === "open";
  const liveSurvey = roundState?.survey?.status === "open";
  const livePresentation = roundState?.presentation?.status === "live";
  if (!allowUnload && (liveRound || liveSurvey || livePresentation)) {
    event.preventDefault();
    event.returnValue = "";
  }
});

hostProfileDialog = createProfileDialog({
  dialog: hostProfileDialogElement,
  form: hostProfileForm,
  nameInput: hostProfileNameInput,
  avatarGrid: hostProfileAvatarGrid,
  colorGrid: hostProfileColorGrid,
  error: hostProfileError,
  closeButton: hostProfileClose,
  skipButton: hostProfileSkip,
  saveButton: hostProfileSave,
  onSave: async (profile) => {
    const result = await api("/api/host/profile", {
      method: "POST",
      body: profile,
    });
    hostProfile = result.hostProfile || profile;
    renderHostProfileChip();
  },
});

hostProfileButton?.addEventListener("click", () => {
  hostProfileDialog?.open(hostProfile);
});

renderHostProfileChip();
init();
