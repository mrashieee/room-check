/*
 * Room Check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { loadTheme } from "./theme.js";

const title = document.querySelector("#controller-title");
const stateLabel = document.querySelector("#controller-state");
const note = document.querySelector("#controller-note");
const tabs = document.querySelector("#controller-tabs");
const pollForm = document.querySelector("#controller-poll-form");
const pollQuestion = document.querySelector("#controller-poll-question");
const pollOptions = document.querySelector("#controller-poll-options");
const pollAddOption = document.querySelector("#controller-add-option");
const pollDuration = document.querySelector("#controller-poll-duration");
const spinOnTie = document.querySelector("#controller-spin-on-tie");
const allowCustom = document.querySelector("#controller-allow-custom");
const pollStart = document.querySelector("#controller-poll-start");
const handsForm = document.querySelector("#controller-hands-form");
const handsQuestion = document.querySelector("#controller-hands-question");
const handsStart = document.querySelector("#controller-hands-start");
const interaction = document.querySelector("#controller-interaction");
const interactionKind = document.querySelector("#controller-interaction-kind");
const interactionQuestion = document.querySelector("#controller-interaction-question");
const interactionCount = document.querySelector("#controller-interaction-count");
const interactionResults = document.querySelector("#controller-results");
const interactionAction = document.querySelector("#controller-interaction-action");
const interactionTiebreak = document.querySelector("#controller-interaction-tiebreak");
const interactionTimer = document.querySelector("#controller-interaction-timer");
const interactionBack = document.querySelector("#controller-interaction-back");
const loginPanel = document.querySelector("#controller-login");
const passwordInput = document.querySelector("#controller-password");
const loginButton = document.querySelector("#controller-login-submit");
const loginError = document.querySelector("#controller-login-error");
const livePanel = document.querySelector("#controller-live");
const slidePanel = document.querySelector("#controller-slide-panel");
const slideImage = document.querySelector("#controller-slide-image");
const richActionsPanel = document.querySelector("#controller-rich-actions");
const richActionsList = document.querySelector("#controller-rich-list");
const notesSection = document.querySelector("#controller-notes");
const notesToggle = document.querySelector("#controller-notes-toggle");
const notesToggleLabel = document.querySelector("#controller-notes-toggle-label");
const notesPanel = document.querySelector("#controller-notes-panel");
const notesHeading = document.querySelector("#controller-notes-heading");
const notesText = document.querySelector("#controller-notes-text");
const counter = document.querySelector("#controller-counter");
const fitWidthButton = document.querySelector("#controller-fit-width");
const fitPageButton = document.querySelector("#controller-fit-page");
const prevButton = document.querySelector("#controller-prev");
const nextButton = document.querySelector("#controller-next");
const rotateButton = document.querySelector("#controller-rotate");
const endSessionButton = document.querySelector("#controller-end-session");
const slideList = document.querySelector("#controller-list");

const token = new URLSearchParams(location.search).get("token") || "";
let presentation = null;
let round = null;
let survey = null;
let activeTab = "slides";
let pollTimer = null;
let roundTimer = null;
let scrollTimer = null;
let scrollInFlight = false;
let pendingScroll = null;
let lastScrollRatio = 0;
let renderedScrollSlideKey = "";
let richActionBusy = false;
let notesOpen = false;
let controlBusy = false;
let refreshBusy = false;
let serverOffset = 0;

async function request(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let response;
  try {
    response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      signal: options.signal || controller.signal,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { "X-Controller-Token": token } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    const error = new Error("Could not reach the projector. Check the connection.");
    error.status = 0;
    throw error;
  } finally {
    clearTimeout(timer);
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // No body.
  }
  if (!response.ok) {
    const error = new Error(payload?.error || "Request failed.");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function pollOptionValues() {
  return Array.from(pollOptions.querySelectorAll("input")).map((input) => input.value);
}

function renderPollOptionInputs(values = null) {
  const current = values || pollOptionValues();
  const next = current.length >= 2 ? current : ["", ""];
  pollOptions.replaceChildren();
  next.forEach((value, index) => {
    const row = document.createElement("div");
    row.className = "controller-option-row";
    const input = document.createElement("input");
    input.className = "text-input";
    input.type = "text";
    input.maxLength = 52;
    input.placeholder = `Answer ${index + 1}`;
    input.value = value;
    input.autocomplete = "off";
    row.append(input);
    if (next.length > 2) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "controller-option-remove";
      remove.setAttribute("aria-label", `Remove answer ${index + 1}`);
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        renderPollOptionInputs(pollOptionValues().filter((_, itemIndex) => itemIndex !== index));
      });
      row.append(remove);
    }
    pollOptions.append(row);
  });
  pollAddOption.disabled = next.length >= 10;
}

function clearRoundTimer() {
  if (roundTimer) clearInterval(roundTimer);
  roundTimer = null;
  interactionTimer.hidden = true;
  interactionTimer.textContent = "";
}

function updateRoundTimer(round) {
  if (!round?.endsAt) {
    clearRoundTimer();
    return;
  }
  const remaining = Math.max(0, round.endsAt - (Date.now() + serverOffset));
  if (!remaining) {
    clearRoundTimer();
    return;
  }
  const total = Math.ceil(remaining / 1000);
  interactionTimer.hidden = false;
  interactionTimer.textContent = `Closes in ${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function startRoundTimer(round) {
  clearRoundTimer();
  if (!round?.endsAt) return;
  updateRoundTimer(round);
  roundTimer = setInterval(() => updateRoundTimer(round), 500);
}

function setState(label) {
  stateLabel.textContent = label;
}

function setTab(tab) {
  activeTab = tab;
  render();
}

function renderTabs() {
  const live = presentation?.status === "live";
  const currentTab = round?.mode === "poll" || round?.mode === "hands" ? round.mode : activeTab;
  tabs.hidden = !live;
  tabs.querySelectorAll("[data-tab]").forEach((button) => {
    const isActive = button.dataset.tab === currentTab;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

function render() {
  renderTabs();
  pollForm.hidden = true;
  handsForm.hidden = true;
  interaction.hidden = true;
  livePanel.hidden = true;
  endSessionButton.hidden = !presentation || presentation.status !== "live";

  if (!presentation) {
    title.textContent = "Controller";
    setState("Waiting");
    note.textContent = "Waiting for the projector to open a presentation.";
    return;
  }

  title.textContent = presentation.title || "Controller";
  if (presentation.status === "ready") {
    setState("Ready");
    note.textContent = "The deck is ready. Start it from the projector screen.";
    return;
  }
  if (presentation.status === "closed") {
    setState("Ended");
    note.textContent = "This presentation has ended.";
    return;
  }

  setState("Live");
  const surveyOnScreen = survey && (survey.status === "open" || presentation.activeView === "survey");
  if (surveyOnScreen) {
    clearRoundTimer();
    renderSurveyInteraction();
    return;
  }
  if (round) {
    renderInteraction();
    return;
  }
  clearRoundTimer();

  note.textContent =
    activeTab === "slides"
      ? "You are controlling the projector."
      : "Prepare a quick interaction.";
  if (activeTab === "poll") {
    pollForm.hidden = false;
  } else if (activeTab === "hands") {
    handsForm.hidden = false;
  } else {
    livePanel.hidden = false;
    renderSlides();
  }
}

function formatMediaDuration(seconds, mode = "round") {
  const value = Math.max(0, Number(seconds) || 0);
  let total = Math.round(value);
  if (mode === "floor") total = Math.floor(value);
  else if (mode === "ceil") total = Math.ceil(value);
  if (!total) return "0:00";
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins + ":" + String(secs).padStart(2, "0");
}

function richActionMeta(item) {
  if (!item || typeof item !== "object") return "";
  if (item.kind === "link") {
    if (item.linkType === "external") {
      try {
        const url = new URL(item.url);
        const host = url.protocol === "http:" || url.protocol === "https:" ? url.host : item.url;
        return host + " · opens in a new tab";
      } catch {
        return "Opens in a new tab";
      }
    }
    if (item.linkType === "slide") return "Jumps to slide " + (Number(item.slide) + 1);
    const jumpLabels = {
      nextslide: "Next slide",
      previousslide: "Previous slide",
      firstslide: "First slide",
      lastslide: "Last slide",
      lastslideviewed: "Last slide viewed",
      endshow: "End show",
    };
    return jumpLabels[item.jump] || "Slide action";
  }
  if (item.kind === "media") {
    const kind = item.media === "audio" ? "Audio" : "Video";
    const duration = item.duration ? formatMediaDuration(item.duration) : "";
    let state = item.playing ? "Playing" : "Paused";
    if (item.muted) state += " · muted";
    return [kind, duration, state].filter(Boolean).join(" · ");
  }
  if (item.kind === "trigger") return "Plays the animation trigger on the projector";
  return "";
}

function richActionBadge(item) {
  if (item.kind === "link") return item.linkType === "external" ? "Open ↗" : "Go";
  return "Trigger";
}

function richActionsStructure(actions) {
  return JSON.stringify(
    actions.map((item) => {
      if (!item || typeof item !== "object") return item;
      if (item.kind !== "media") return item;
      const copy = { ...item };
      delete copy.playing;
      delete copy.currentTime;
      delete copy.muted;
      delete copy.volume;
      delete copy.duration;
      return copy;
    }),
  );
}

function clearRichActions() {
  if (!richActionsPanel || !richActionsList) return;
  richActionsPanel.hidden = true;
  richActionsList.replaceChildren();
  richActionsPanel.dataset.signature = "";
}

function clearRichNotes() {
  if (!notesSection) return;
  notesSection.hidden = true;
  if (notesPanel) notesPanel.hidden = true;
}

function renderRichNotes() {
  if (!notesSection) return;
  const rich = presentation?.kind === "rich" ? presentation.rich : null;
  if (!rich || presentation.status !== "live") {
    clearRichNotes();
    return;
  }
  notesSection.hidden = false;
  const index = Math.min(
    Math.max(Number(presentation.currentIndex) || 0, 0),
    Math.max(0, (Number(rich.slideCount) || 1) - 1),
  );
  const notes = typeof rich.notes === "string" ? rich.notes.trim() : "";
  notesToggle.setAttribute("aria-expanded", notesOpen ? "true" : "false");
  notesToggleLabel.textContent = notesOpen ? "Hide notes" : "Show notes";
  notesPanel.hidden = !notesOpen;
  notesHeading.textContent = `Slide ${index + 1} notes`;
  notesText.textContent = notes || "No speaker notes on this slide.";
  notesText.classList.toggle("controller-notes-empty", !notes);
}

function setRichActionsBusy(busy) {
  if (!richActionsList) return;
  richActionsList.querySelectorAll("button, input").forEach((control) => {
    control.disabled = busy;
  });
  richActionsList.querySelectorAll("a").forEach((control) => {
    control.classList.toggle("is-busy", busy);
  });
}

function createRichActionControl(item) {
  const external = item.kind === "link" && item.linkType === "external";
  let control;
  if (external) {
    control = document.createElement("a");
    if (/^(https?:|mailto:|tel:)/i.test(String(item.url || ""))) control.href = item.url;
    control.target = "_blank";
    control.rel = "noopener noreferrer";
  } else {
    control = document.createElement("button");
    control.type = "button";
    control.addEventListener("click", () => activateRichAction(item.id));
  }
  control.className = "controller-rich-action";
  const main = document.createElement("span");
  main.className = "controller-rich-action-main";
  const label = document.createElement("span");
  label.className = "controller-rich-action-label";
  label.textContent = item.label || "Slide action";
  const meta = document.createElement("span");
  meta.className = "controller-rich-action-meta";
  meta.textContent = richActionMeta(item);
  main.append(label, meta);
  const badge = document.createElement("span");
  badge.className = "controller-rich-badge";
  badge.textContent = richActionBadge(item);
  control.append(main, badge);
  return control;
}

function createRichMediaCard(item) {
  const card = document.createElement("div");
  card.className = "controller-rich-media";
  card.dataset.itemId = item.id;

  const top = document.createElement("div");
  top.className = "controller-rich-media-top";
  const main = document.createElement("span");
  main.className = "controller-rich-action-main";
  const label = document.createElement("span");
  label.className = "controller-rich-action-label";
  label.textContent = item.label || (item.media === "audio" ? "Audio" : "Video");
  const meta = document.createElement("span");
  meta.className = "controller-rich-action-meta";
  main.append(label, meta);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "controller-rich-media-button controller-rich-media-toggle";
  toggle.addEventListener("click", () => sendRichMediaCommand(item.id, "toggle"));
  top.append(main, toggle);

  const timeline = document.createElement("div");
  timeline.className = "controller-rich-media-row";
  const seek = document.createElement("input");
  seek.type = "range";
  seek.className = "controller-rich-range controller-rich-media-seek";
  seek.min = "0";
  seek.step = "0.1";
  seek.value = "0";
  seek.setAttribute("aria-label", "Seek " + (item.label || "media"));
  seek.addEventListener("input", () => {
    seek.dataset.dragging = "1";
    const time = card.querySelector(".controller-rich-time");
    const duration = Number(seek.max) || 0;
    if (time) {
      time.textContent =
        formatMediaDuration(seek.value, "floor") + " / " + (duration ? formatMediaDuration(duration) : "--:--");
    }
  });
  seek.addEventListener("change", () => {
    delete seek.dataset.dragging;
    sendRichMediaCommand(item.id, "seek", Number(seek.value));
  });
  const time = document.createElement("span");
  time.className = "controller-rich-time";
  timeline.append(seek, time);

  const volumeRow = document.createElement("div");
  volumeRow.className = "controller-rich-media-row controller-rich-volume-row";
  const mute = document.createElement("button");
  mute.type = "button";
  mute.className = "controller-rich-media-button controller-rich-mute";
  mute.addEventListener("click", () => {
    sendRichMediaCommand(item.id, "mute", card.dataset.muted !== "1");
  });
  const volume = document.createElement("input");
  volume.type = "range";
  volume.className = "controller-rich-range controller-rich-media-volume";
  volume.min = "0";
  volume.max = "1";
  volume.step = "0.05";
  volume.value = "1";
  volume.setAttribute("aria-label", "Volume for " + (item.label || "media"));
  volume.addEventListener("input", () => {
    volume.dataset.dragging = "1";
  });
  volume.addEventListener("change", () => {
    delete volume.dataset.dragging;
    sendRichMediaCommand(item.id, "volume", Number(volume.value));
  });
  volumeRow.append(mute, volume);

  card.append(top, timeline, volumeRow);
  return card;
}

function updateRichMediaCard(card, item) {
  const durationValue = Number(item.duration);
  const duration = Number.isFinite(durationValue) && durationValue > 0 ? durationValue : 0;
  const currentValue = Number(item.currentTime);
  const currentTime = Number.isFinite(currentValue) && currentValue > 0 ? currentValue : 0;
  card.dataset.duration = String(duration);
  card.dataset.muted = item.muted ? "1" : "0";
  card.classList.toggle("is-playing", Boolean(item.playing));

  const toggle = card.querySelector(".controller-rich-media-toggle");
  if (toggle) {
    toggle.textContent = item.playing ? "Pause" : "Play";
    toggle.setAttribute("aria-label", (item.playing ? "Pause " : "Play ") + (item.label || "media"));
  }
  const meta = card.querySelector(".controller-rich-action-meta");
  if (meta) meta.textContent = richActionMeta(item);

  const seek = card.querySelector(".controller-rich-media-seek");
  const time = card.querySelector(".controller-rich-time");
  if (seek) {
    seek.max = String(duration || Math.max(currentTime, 1));
    const dragging = seek.dataset.dragging === "1";
    if (!dragging && document.activeElement !== seek) {
      seek.value = String(Math.min(currentTime, Number(seek.max) || currentTime));
    }
    const position = dragging ? Number(seek.value) : currentTime;
    if (time) {
      time.textContent =
        formatMediaDuration(position, "floor") + " / " + (duration ? formatMediaDuration(duration) : "--:--");
    }
  }

  const mute = card.querySelector(".controller-rich-mute");
  if (mute) {
    const muted = Boolean(item.muted);
    mute.textContent = muted ? "Unmute" : "Mute";
    mute.setAttribute("aria-pressed", muted ? "true" : "false");
    mute.setAttribute("aria-label", (muted ? "Unmute " : "Mute ") + (item.label || "media"));
  }
  const volume = card.querySelector(".controller-rich-media-volume");
  if (volume) {
    const dragging = volume.dataset.dragging === "1";
    if (!dragging && document.activeElement !== volume) {
      if (item.muted) volume.value = "0";
      else volume.value = String(typeof item.volume === "number" ? item.volume : 1);
    }
  }
}

function renderRichActions() {
  if (!richActionsPanel || !richActionsList) return;
  const rich = presentation?.kind === "rich" ? presentation.rich : null;
  const actions = rich && Array.isArray(rich.actions) ? rich.actions : [];
  if (!rich || presentation.status !== "live" || !actions.length) {
    clearRichActions();
    return;
  }
  const signature = richActionsStructure(actions);
  richActionsPanel.hidden = false;
  if (richActionsPanel.dataset.signature !== signature) {
    richActionsPanel.dataset.signature = signature;
    richActionsList.replaceChildren();
    for (const item of actions) {
      if (!item || !item.id) continue;
      richActionsList.append(item.kind === "media" ? createRichMediaCard(item) : createRichActionControl(item));
    }
  }
  const mediaItems = new Map();
  for (const item of actions) {
    if (item && item.kind === "media") mediaItems.set(item.id, item);
  }
  richActionsList.querySelectorAll(".controller-rich-media").forEach((card) => {
    const item = mediaItems.get(card.dataset.itemId);
    if (item) updateRichMediaCard(card, item);
  });
}

async function activateRichAction(itemId) {
  if (richActionBusy || !itemId) return;
  richActionBusy = true;
  setRichActionsBusy(true);
  try {
    const payload = await request("/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "activate", itemId }),
    });
    presentation = payload.presentation;
    render();
  } catch (error) {
    if (error.status === 401) {
      note.textContent = "This controller pairing expired. Scan the projector QR again.";
    } else {
      note.textContent = error?.message || "Could not run that slide action.";
    }
  } finally {
    richActionBusy = false;
    setRichActionsBusy(false);
    renderRichActions();
  }
}

async function sendRichMediaCommand(itemId, mediaAction, value) {
  if (richActionBusy || !itemId) return;
  richActionBusy = true;
  setRichActionsBusy(true);
  try {
    const body = { action: "activate", itemId, mediaAction };
    if (value !== undefined) body.value = value;
    const payload = await request("/api/presentation/control", {
      method: "POST",
      body: JSON.stringify(body),
    });
    presentation = payload.presentation;
    render();
  } catch (error) {
    if (error.status === 401) {
      note.textContent = "This controller pairing expired. Scan the projector QR again.";
    } else {
      note.textContent = error?.message || "Could not control that media.";
    }
  } finally {
    richActionBusy = false;
    setRichActionsBusy(false);
    renderRichActions();
  }
}

function renderSlides() {
  const isRich = presentation.kind === "rich";
  const slideCount = isRich ? presentation.rich?.slideCount || 0 : presentation.slides.length;
  const noSlides = slideCount === 0;
  slidePanel.classList.toggle("is-empty", noSlides);
  if (isRich && !noSlides) {
    slideImage.hidden = true;
    slidePanel.classList.add("is-rich");
    fitWidthButton.disabled = true;
    fitPageButton.disabled = true;
    rotateButton.disabled = true;
    fitWidthButton.classList.remove("is-active");
    fitPageButton.classList.remove("is-active");
    const index = Math.min(
      Math.max(Number(presentation.currentIndex) || 0, 0),
      Math.max(0, slideCount - 1),
    );
    const step = Number(presentation.rich?.step) || 0;
    const steps = presentation.rich?.steps;
    counter.textContent = `${index + 1} / ${slideCount}`;
    note.textContent = "PowerPoint deck is live. Use Previous/Next for animations; media controls and links are below.";
    prevButton.disabled = (index === 0 && step <= 0) || controlBusy;
    nextButton.disabled = (index >= slideCount - 1 && steps !== null && step >= steps) || controlBusy;
    renderSlideList(index);
    renderRichNotes();
    renderRichActions();
    return;
  }
  clearRichActions();
  clearRichNotes();
  slidePanel.classList.remove("is-rich");
  slideImage.hidden = noSlides;
  fitWidthButton.disabled = noSlides;
  fitPageButton.disabled = noSlides;
  prevButton.disabled = noSlides || controlBusy;
  nextButton.disabled = noSlides || controlBusy;
  rotateButton.disabled = noSlides || controlBusy;
  if (noSlides) {
    counter.textContent = "No slides";
    note.textContent = "No slides yet. Use Poll or Hands.";
    renderSlideList(0);
    clearRichActions();
    clearRichNotes();
    return;
  }
  const index = Math.min(
    Math.max(Number(presentation.currentIndex) || 0, 0),
    Math.max(0, presentation.slides.length - 1),
  );
  const slide = presentation.slides[index];
  if (slide) {
    if (slideImage.getAttribute("src") !== slide.src) slideImage.src = slide.src;
    slideImage.alt = slide.name || `Slide ${index + 1}`;
    slideImage.style.transform = `rotate(${Number(slide.rotation) || 0}deg)`;
    slidePanel.dataset.fit = presentation.fitMode === "page" ? "page" : "width";
    counter.textContent = `${index + 1} / ${presentation.slides.length}`;
    const scrollKey = `${slide.id}:${presentation.fitMode}:${slide.rotation || 0}`;
    if (renderedScrollSlideKey !== scrollKey) {
      renderedScrollSlideKey = scrollKey;
      clearTimeout(scrollTimer);
      pendingScroll = null;
      requestAnimationFrame(applyControllerScroll);
    }
  }
  fitWidthButton.classList.toggle("is-active", presentation.fitMode !== "page");
  fitPageButton.classList.toggle("is-active", presentation.fitMode === "page");
  fitWidthButton.setAttribute("aria-pressed", presentation.fitMode !== "page" ? "true" : "false");
  fitPageButton.setAttribute("aria-pressed", presentation.fitMode === "page" ? "true" : "false");
  prevButton.disabled = index === 0 || controlBusy;
  nextButton.disabled = index >= presentation.slides.length - 1 || controlBusy;
  renderSlideList(index);
}

function applyControllerScroll() {
  if (!presentation) return;
  const max = slidePanel.scrollHeight - slidePanel.clientHeight;
  if (presentation.fitMode === "page" || max <= 0) {
    slidePanel.scrollTop = 0;
    lastScrollRatio = 0;
    return;
  }
  const ratio = Math.min(1, Math.max(0, Number(presentation.scroll) || 0));
  slidePanel.scrollTop = Math.round(ratio * max);
  lastScrollRatio = ratio;
}

async function sendScroll(ratio) {
  if (scrollInFlight) {
    pendingScroll = ratio;
    return;
  }
  scrollInFlight = true;
  try {
    const payload = await request("/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({
        action: "scroll",
        scroll: ratio,
        index: presentation?.currentIndex ?? 0,
      }),
    });
    presentation = payload.presentation;
  } catch {
    // A dropped scroll frame is not worth interrupting the controller.
  } finally {
    scrollInFlight = false;
    if (pendingScroll !== null) {
      const next = pendingScroll;
      pendingScroll = null;
      sendScroll(next);
    }
  }
}

function queueScroll() {
  if (!presentation || presentation.status !== "live" || presentation.fitMode === "page") return;
  const max = slidePanel.scrollHeight - slidePanel.clientHeight;
  if (max <= 0) return;
  const ratio = Math.min(1, Math.max(0, slidePanel.scrollTop / max));
  if (Math.abs(ratio - lastScrollRatio) < 0.004) return;
  lastScrollRatio = ratio;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => sendScroll(ratio), 70);
}

function renderSlideList(currentIndex) {
  const rich = presentation?.kind === "rich";
  const richCount = rich ? presentation.rich?.slideCount || 0 : 0;
  const signature = rich
    ? `rich:${presentation.id}:${richCount}`
    : (presentation?.slides || []).map((slide) => slide.id).join("|");
  if (slideList.dataset.signature !== signature) {
    slideList.dataset.signature = signature;
    slideList.replaceChildren();
    if (rich) {
      for (let index = 0; index < richCount; index += 1) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "controller-slide-button controller-slide-button--rich";
        button.dataset.index = String(index);
        button.setAttribute("aria-label", `Open slide ${index + 1}`);
        button.textContent = String(index + 1).padStart(2, "0");
        button.addEventListener("click", () => control("goto", index));
        slideList.append(button);
      }
    } else {
      for (const [index, slide] of presentation.slides.entries()) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "controller-slide-button";
        button.dataset.index = String(index);
        button.setAttribute("aria-label", `Open slide ${index + 1}: ${slide.name}`);
        const image = document.createElement("img");
        image.src = slide.src;
        image.alt = "";
        button.append(image);
        button.addEventListener("click", () => control("goto", index));
        slideList.append(button);
      }
    }
  }
  slideList.querySelectorAll(".controller-slide-button").forEach((button) => {
    button.classList.toggle("is-current", Number(button.dataset.index) === currentIndex);
  });
}

function renderSurveyInteraction() {
  interaction.hidden = false;
  const closed = survey.status === "closed";
  interactionKind.textContent = closed ? "Survey closed" : "Survey live";
  interactionQuestion.textContent = survey.title || "Survey";
  interactionCount.textContent = `${survey.questions?.length || 0} ${(survey.questions?.length || 0) === 1 ? "question" : "questions"}`;
  interactionResults.replaceChildren();
  interactionAction.hidden = true;
  interactionBack.hidden = false;
  interactionBack.textContent = "Back to slides";
  note.textContent = closed
    ? "Survey closed. Results are on the audience screens."
    : "The host console shows live response counts.";
}

function renderInteraction() {
  interaction.hidden = false;
  interactionQuestion.textContent = round.question;
  interactionResults.replaceChildren();
  interactionAction.hidden = false;
  interactionBack.hidden = false;

  if (round.mode === "hands") {
    clearRoundTimer();
    interactionTiebreak.hidden = true;
    const closed = round.status === "closed";
    interactionKind.textContent = closed ? "Hands closed" : "Hands live";
    interactionCount.textContent = `${round.raisedCount || 0} hands ${closed ? "raised" : "up"}`;
    interactionAction.textContent = "Close hands";
    interactionAction.hidden = closed;
    interactionBack.textContent = "Back to slides";
    return;
  }

  const revealed = round.status === "revealed";
  interactionKind.textContent =
    round.tieBreak?.status === "spinning" ? "Tie-breaker spinning" : revealed ? "Poll results" : "Poll live";
  interactionCount.textContent = `${round.totalVotes || 0} votes in`;
  interactionAction.textContent = "Reveal results";
  interactionAction.hidden = revealed;
  interactionBack.textContent = "Back to slides";
  if (!revealed) {
    startRoundTimer(round);
    interactionTiebreak.hidden = true;
    return;
  }

  clearRoundTimer();
  const tieReady =
    round.spinOnTie &&
    (round.results?.winners?.length || 0) > 1 &&
    round.tieBreak?.status !== "done" &&
    round.tieBreak?.status !== "spinning";
  interactionTiebreak.hidden = !tieReady;
  interactionTiebreak.disabled = round.tieBreak?.status === "spinning";
  const tieWinner = round.tieBreak?.status === "done" ? round.tieBreak.winnerOptionId : null;
  const ordered = [...(round.results?.options || [])].sort((a, b) => b.count - a.count);
  for (const option of ordered) {
    const row = document.createElement("div");
    row.className = "controller-result-row";
    row.dataset.color = option.color || "lime";
    row.classList.toggle("is-winner", option.optionId === tieWinner);
    const label = document.createElement("span");
    label.textContent = option.label;
    const value = document.createElement("strong");
    value.textContent = `${option.count} · ${option.percent}%`;
    const track = document.createElement("div");
    track.className = "controller-result-track";
    const fill = document.createElement("span");
    fill.style.width = `${option.percent}%`;
    track.append(fill);
    row.append(label, value, track);
    interactionResults.append(row);
  }
}

let lastStateRev = 0;

async function refresh() {
  if (refreshBusy) return;
  refreshBusy = true;
  try {
    const payload = await request("/api/controller/state");
    const incomingRev = Number(payload?.rev) || 0;
    if (incomingRev && incomingRev <= lastStateRev) return;
    if (incomingRev) lastStateRev = incomingRev;
    const now = Number(payload?.state?.now);
    if (Number.isFinite(now)) serverOffset = now - Date.now();
    presentation = payload.state?.presentation || null;
    round = payload.state?.round || null;
    survey = payload.state?.survey || null;
    render();
  } catch (error) {
    if (error?.status === 401) {
      note.textContent = token
        ? "This controller pairing expired. Scan the projector QR again or use the host password."
        : "Enter the host password to pair this controller.";
      loginPanel.hidden = false;
    } else {
      note.textContent = "Could not reach the projector. Keep this page open.";
    }
  } finally {
    refreshBusy = false;
  }
}

async function control(action, index, fitMode) {
  if (controlBusy) return;
  controlBusy = true;
  prevButton.disabled = true;
  nextButton.disabled = true;
  try {
    const payload = await request("/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action, index, fitMode }),
    });
    presentation = payload.presentation;
    render();
  } catch (error) {
    if (error.status === 401) {
      note.textContent = token
        ? "This controller pairing expired. Scan the projector QR again."
        : "Enter the host password to pair this controller.";
      if (!token) loginPanel.hidden = false;
    } else {
      note.textContent = error?.message || "Could not control the presentation.";
    }
  } finally {
    controlBusy = false;
    render();
  }
}

async function startPoll() {
  const question = pollQuestion.value.trim();
  const options = Array.from(pollOptions.querySelectorAll("input"))
    .map((input) => input.value.trim())
    .filter(Boolean);
  if (!question) {
    note.textContent = "Write a poll question.";
    return;
  }
  if (options.length < 2) {
    note.textContent = "Add at least two answers.";
    return;
  }
  pollStart.disabled = true;
  try {
    await request("/api/presentation/interaction", {
      method: "POST",
      body: JSON.stringify({
        mode: "poll",
        title: presentation.title,
        question,
        options,
        durationSec: Number(pollDuration.value) || 0,
        spinOnTie: spinOnTie.checked,
        allowCustom: allowCustom.checked,
      }),
    });
    await refresh();
  } catch (error) {
    if (error.status === 401) {
      note.textContent = token
        ? "This controller pairing expired. Scan the projector QR again."
        : "Enter the host password to pair this controller.";
      if (!token) loginPanel.hidden = false;
    } else {
      note.textContent = error?.message || "Could not open the poll.";
    }
  } finally {
    pollStart.disabled = false;
  }
}

async function startHands() {
  const question = handsQuestion.value.trim();
  if (!question) {
    note.textContent = "Write a question for Live Hands.";
    return;
  }
  handsStart.disabled = true;
  try {
    await request("/api/presentation/interaction", {
      method: "POST",
      body: JSON.stringify({ mode: "hands", title: presentation.title, question }),
    });
    await refresh();
  } catch (error) {
    if (error.status === 401) {
      note.textContent = token
        ? "This controller pairing expired. Scan the projector QR again."
        : "Enter the host password to pair this controller.";
      if (!token) loginPanel.hidden = false;
    } else {
      note.textContent = error?.message || "Could not open Live Hands.";
    }
  } finally {
    handsStart.disabled = false;
  }
}

async function spinTiebreak() {
  if (controlBusy) return;
  controlBusy = true;
  interactionTiebreak.disabled = true;
  try {
    await request("/api/presentation/interaction/tiebreak", { method: "POST" });
    await refresh();
  } catch (error) {
    note.textContent = error?.message || "Could not spin the tie-breaker.";
  } finally {
    controlBusy = false;
    render();
  }
}

async function handleInteractionAction() {
  if (!round || controlBusy) return;
  controlBusy = true;
  try {
    if (round.mode === "hands") {
      await request("/api/presentation/interaction/close-hands", { method: "POST" });
    } else {
      await request("/api/presentation/interaction/reveal", { method: "POST" });
    }
    await refresh();
  } catch (error) {
    note.textContent = error?.message || "Could not update the interaction.";
  } finally {
    controlBusy = false;
    render();
  }
}

async function endInteraction() {
  if (controlBusy) return;
  const closingSurvey = Boolean(survey && survey.status === "open");
  const surveyAlreadyClosed = Boolean(survey && survey.status === "closed");
  if (
    (round || survey) &&
    !window.confirm(
      closingSurvey
        ? "Close this survey? Results stay on the audience screens and the projector returns to slides."
        : surveyAlreadyClosed
          ? "Return to slides? The survey results stay on the audience screens."
          : "Return to slides? This clears the current interaction.",
    )
  ) {
    return;
  }
  controlBusy = true;
  try {
    await request("/api/presentation/interaction/end", { method: "POST" });
    activeTab = "slides";
    clearRoundTimer();
    await refresh();
  } catch (error) {
    note.textContent = error?.message || "Could not return to slides.";
  } finally {
    controlBusy = false;
    render();
  }
}

async function endPresentationSession() {
  if (!presentation || presentation.status !== "live" || controlBusy) return;
  if (!window.confirm("End the presentation for everyone?")) return;
  controlBusy = true;
  endSessionButton.disabled = true;
  try {
    const payload = await request("/api/presentation/end", { method: "POST" });
    presentation = payload.presentation || (presentation ? { ...presentation, status: "closed" } : null);
    round = null;
    survey = null;
    clearRoundTimer();
    location.href = "/thanks-host";
    return;
  } catch (error) {
    note.textContent = error?.message || "Could not end the session.";
  } finally {
    controlBusy = false;
    endSessionButton.disabled = false;
    render();
  }
}

async function login(event) {
  event?.preventDefault();
  loginError.hidden = true;
  loginButton.disabled = true;
  const original = loginButton.textContent;
  loginButton.textContent = "Checking…";
  try {
    await request("/api/host/login", {
      method: "POST",
      body: JSON.stringify({ password: passwordInput.value }),
    });
    loginPanel.hidden = true;
    await refresh();
  } catch (error) {
    loginError.textContent = error?.message || "That password is not right.";
    loginError.hidden = false;
    passwordInput.select();
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = original;
  }
}

prevButton.addEventListener("click", () => control("prev"));
nextButton.addEventListener("click", () => control("next"));
rotateButton.addEventListener("click", () => control("rotate"));
fitWidthButton.addEventListener("click", () => control("fit", undefined, "width"));
fitPageButton.addEventListener("click", () => control("fit", undefined, "page"));
slidePanel.addEventListener("scroll", queueScroll, { passive: true });
slideImage.addEventListener("load", () => requestAnimationFrame(applyControllerScroll));
notesToggle?.addEventListener("click", () => {
  notesOpen = !notesOpen;
  renderRichNotes();
});
pollAddOption.addEventListener("click", () => {
  const values = pollOptionValues();
  if (values.length < 10) renderPollOptionInputs([...values, ""]);
});
pollStart.addEventListener("click", startPoll);
handsStart.addEventListener("click", startHands);
interactionAction.addEventListener("click", handleInteractionAction);
interactionTiebreak.addEventListener("click", spinTiebreak);
interactionBack.addEventListener("click", endInteraction);
endSessionButton.addEventListener("click", endPresentationSession);
tabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (!button || round) return;
  setTab(button.dataset.tab);
});
loginPanel.addEventListener("submit", login);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
  location.href = "/present";
});

function startPolling() {
  if (pollTimer) return;
  refresh();
  pollTimer = setInterval(refresh, 1000);
}

function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}

async function init() {
  await loadTheme();
  renderPollOptionInputs(["", ""]);
  if (!token) {
    try {
      const auth = await request("/api/host/me");
      if (!auth.authed) loginPanel.hidden = false;
    } catch {
      loginPanel.hidden = false;
    }
  }
  await refresh();
  startPolling();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    stopPolling();
  } else {
    startPolling();
  }
});

window.addEventListener("beforeunload", stopPolling);
init();
