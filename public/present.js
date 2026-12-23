/*
 * Room Check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { copyText, formatVoteCount, pluralize } from "./common.js";
import { loadTheme } from "./theme.js";

const loadingView = document.querySelector("#present-loading");
const authView = document.querySelector("#present-auth");
const setupView = document.querySelector("#present-setup");
const displayView = document.querySelector("#present-display");
const titleInput = document.querySelector("#present-title");
const fileInput = document.querySelector("#present-files");
const pickButton = document.querySelector("#present-pick");
const statusLine = document.querySelector("#present-status");
const slideList = document.querySelector("#slide-list");
const startButton = document.querySelector("#present-start");
const resumeButton = document.querySelector("#present-resume");
const stopPresentationButton = document.querySelector("#present-stop-presentation");
const discardButton = document.querySelector("#present-discard");
const qrPanel = document.querySelector("#present-qr-panel");
const qrImage = document.querySelector("#present-qr");
const qrUrl = document.querySelector("#present-qr-url");
const copyController = document.querySelector("#present-copy");
const newController = document.querySelector("#present-new-controller");
const connectionPill = document.querySelector("#present-connection");
const connectionLabel = document.querySelector("#present-connection-label");
const audienceMode = document.querySelector("#present-audience-mode");
const audienceUrl = document.querySelector("#present-audience-url");
const audienceNote = document.querySelector("#present-audience-note");
const copyAudience = document.querySelector("#present-audience-copy");
const slideWrap = document.querySelector(".present-slide-wrap");
const displaySlide = document.querySelector("#present-slide");
const richFrame = document.querySelector("#present-rich");
const noSlidesView = document.querySelector("#present-no-slides");
const displayLabel = document.querySelector("#present-display-label");
const displayBar = document.querySelector(".present-display-bar");
const interactionView = document.querySelector("#present-interaction");
const interactionChip = document.querySelector("#present-interaction-chip");
const interactionState = document.querySelector("#present-interaction-state");
const interactionMeta = document.querySelector("#present-interaction-meta");
const interactionQuestion = document.querySelector("#present-interaction-question");
const interactionLede = document.querySelector("#present-interaction-lede");
const interactionCount = document.querySelector("#present-interaction-count");
const interactionCountLabel = document.querySelector("#present-interaction-count-label");
const interactionDetail = document.querySelector("#present-interaction-detail");
const interactionTimer = document.querySelector("#present-interaction-timer");
const interactionOptions = document.querySelector("#present-interaction-options");
const interactionResults = document.querySelector("#present-interaction-results");
const interactionCustom = document.querySelector("#present-interaction-custom");
const prevButton = document.querySelector("#present-prev");
const nextButton = document.querySelector("#present-next");
const rotateButton = document.querySelector("#present-rotate");
const fitButton = document.querySelector("#present-fit");
const backButton = document.querySelector("#present-back");
const fullscreenButton = document.querySelector("#present-fullscreen");
const headerFullscreenButton = document.querySelector("#present-header-fullscreen");
const endSessionButton = document.querySelector("#present-end-session");
const endPresentationButton = document.querySelector("#present-end-presentation");
const lockButton = document.querySelector("#present-lock");
const stopButton = document.querySelector("#present-stop");

let presentation = null;
let round = null;
let survey = null;
let interaction = null;
let controllerToken = "";
let controllerBase = location.origin;
let audienceJoinUrl = "";
let allowUnload = false;
let stateTimer = null;
let uploading = false;
let fitMode = "width";
let displayRefreshBusy = false;
let lastDisplayRev = 0;
let serverOffset = 0;
let controlBusy = false;
let maxSlides = 80;
let richLastTick = 0;
let richLastSyncKey = "";
let titleSaveTimer = null;
let titleSaveBusy = false;
let titleSaveAgain = false;
let displayControlsTimer = null;
const DISPLAY_RESUME_KEY = "roomcheck.present.display";
const OFFICE_PRESENTATION_RE = /\.(ppt|pptx|pptm|pps|ppsx|pot|potx|odp)$/i;
const RICH_PRESENTATION_RE = /\.(pptx|pptm|ppsx|potx)$/i;
let deckReplacedFromRich = false;

function rememberDisplay(showing) {
  try {
    if (showing) sessionStorage.setItem(DISPLAY_RESUME_KEY, "1");
    else sessionStorage.removeItem(DISPLAY_RESUME_KEY);
  } catch {
    // Private browsing or disabled storage; fall back to setup-first.
  }
}

function shouldResumeDisplay() {
  try {
    return sessionStorage.getItem(DISPLAY_RESUME_KEY) === "1";
  } catch {
    return false;
  }
}

function setStatus(message, { error = false } = {}) {
  statusLine.textContent = message;
  statusLine.dataset.state = error ? "error" : "info";
}

function setProjectorConnection(status, label) {
  connectionPill.dataset.status = status;
  connectionLabel.textContent = label;
}

function showThanks() {
  stopDisplayPolling();
  rememberDisplay(false);
  allowUnload = true;
  location.href = "/thanks-host";
}

function applyAudienceConfig(config) {
  if (Number.isInteger(config?.maxSlides) && config.maxSlides > 0) {
    maxSlides = config.maxSlides;
  }
  audienceJoinUrl = config?.joinUrl || "";
  if (!audienceJoinUrl) {
    audienceMode.textContent = "Unavailable";
    audienceUrl.textContent = "—";
    audienceNote.textContent = "Could not load the audience link. Restart the server and reload.";
    return;
  }
  audienceMode.textContent = config.publicUrl ? "Public tunnel" : "LAN";
  audienceUrl.textContent = audienceJoinUrl.replace(/^https?:\/\//, "");
  audienceNote.textContent = config.publicUrl
    ? "Public tunnel link. Keep the tunnel process running during the session."
    : "LAN link. Run npm run share for an audience outside this network.";
}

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
        ...(options.body && !(options.body instanceof Blob) ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    const error = new Error("Could not reach the server. Check the connection.");
    error.status = 0;
    throw error;
  } finally {
    clearTimeout(timer);
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Some endpoints return no body.
  }
  if (response.status === 401) {
    allowUnload = true;
    location.href = "/interactions?next=/present";
    const error = new Error(payload?.error || "Host sign-in required.");
    error.status = 401;
    error.payload = payload;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(payload?.error || "Request failed.");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function normalizedTitle() {
  return titleInput.value.trim() || "Presentation";
}

function scheduleTitleSave(delay = 350) {
  if (!presentation) return;
  clearTimeout(titleSaveTimer);
  titleSaveTimer = setTimeout(() => {
    titleSaveTimer = null;
    void savePresentationTitle();
  }, delay);
}

async function savePresentationTitle() {
  if (!presentation) return;
  if (titleSaveBusy) {
    titleSaveAgain = true;
    return;
  }
  titleSaveBusy = true;
  try {
    do {
      titleSaveAgain = false;
      const nextTitle = normalizedTitle();
      if (!presentation || nextTitle === (presentation.title || "Presentation")) break;
      const payload = await request("/api/host/presentation/title", {
        method: "POST",
        body: JSON.stringify({ title: nextTitle }),
      });
      presentation = payload.presentation || presentation;
      controllerToken = payload.token || controllerToken;
      if (normalizedTitle() !== nextTitle) titleSaveAgain = true;
    } while (titleSaveAgain);
  } catch (error) {
    setStatus(error?.message || "Could not update the presentation title.", { error: true });
  } finally {
    titleSaveBusy = false;
  }
}

function applyPresentation(next) {
  presentation = next;
  if (!presentation) {
    setStatus("Add images, a PDF, or a PowerPoint/ODP file to build the deck, or start a session without slides.");
    titleInput.value = "Presentation";
    slideList.replaceChildren();
    startButton.disabled = false;
    startButton.textContent = "Start session";
    qrPanel.hidden = true;
    updateHeaderActions();
    return;
  }
  titleInput.value = presentation.title || "Presentation";
  fitMode = presentation.fitMode === "page" ? "page" : "width";
  applyFitMode();
  renderSlides();
  const slideCount = presentation.kind === "rich" ? presentation.rich?.slideCount || 0 : presentation.slides.length;
  if (!slideCount) {
    setStatus("No slides yet. Start a session to use Poll, Hands or surveys from the controller.");
  } else if (presentation.kind === "rich") {
    setStatus(`${slideCount} PowerPoint slide${slideCount === 1 ? "" : "s"} ready. Animations, video and links play from the projector.`);
  }
  startButton.disabled = presentation.status === "live";
  startButton.textContent = slideCount === 0 ? "Start session" : "Start presentation";
  resumeButton.hidden = !(presentation.status === "live" && displayView.hidden);
  stopPresentationButton.hidden = presentation.status !== "live";
  updateHeaderActions();
  qrPanel.hidden = !controllerToken;
  if (controllerToken) {
    const url = `${controllerBase}/controller?token=${encodeURIComponent(controllerToken)}`;
    qrUrl.textContent = url.replace(/^https?:\/\//, "");
    qrUrl.dataset.url = url;
    const qrSrc = `/api/qr?data=${encodeURIComponent(url)}`;
    if (qrImage.getAttribute("src") !== qrSrc) qrImage.src = qrSrc;
  }
}

function updateHeaderActions() {
  const live = presentation?.status === "live";
  const interactionVisible = interaction
    ? Boolean(interaction.active)
    : Boolean(round?.status === "open" || survey?.status === "open");
  endPresentationButton.hidden = !live;
  endSessionButton.hidden = false;
  endSessionButton.textContent = live && interactionVisible ? "End interaction" : "End session";
}

function renderSlides() {
  slideList.replaceChildren();
  if (presentation?.kind === "rich" && presentation.rich?.slideCount) {
    const row = document.createElement("div");
    row.className = "slide-row slide-row--rich";
    const badge = document.createElement("span");
    badge.className = "slide-rich-badge";
    badge.textContent = "PowerPoint";
    const name = document.createElement("span");
    const richSlideCount = presentation.rich.slideCount;
    name.textContent = `${richSlideCount} slide${richSlideCount === 1 ? "" : "s"} · animations, video and links`;
    row.append(badge, name);
    slideList.append(row);
    return;
  }
  if (!presentation?.slides?.length) {
    const empty = document.createElement("p");
    empty.className = "slide-empty";
    empty.textContent = "No slides yet. Add images, a PDF or a presentation above.";
    slideList.append(empty);
    return;
  }
  for (const [index, slide] of (presentation?.slides || []).entries()) {
    const row = document.createElement("div");
    row.className = "slide-row";
    const image = document.createElement("img");
    image.src = slide.src;
    image.alt = "";
    const name = document.createElement("span");
    name.textContent = `${index + 1}. ${slide.name}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${slide.name}`);
    remove.addEventListener("click", () => removeSlide(slide.id));
    row.append(image, name, remove);
    slideList.append(row);
  }
}

async function refreshPresentation() {
  const payload = await request("/api/host/state");
  const incomingRev = Number(payload.rev) || 0;
  if (incomingRev) lastDisplayRev = Math.max(lastDisplayRev, incomingRev);
  const now = Number(payload.state?.now);
  if (Number.isFinite(now)) serverOffset = now - Date.now();
  controllerToken = payload.presentationToken || "";
  presentation = payload.state?.presentation || null;
  round = payload.state?.round || null;
  survey = payload.state?.survey || null;
  interaction = payload.state?.interaction || null;
  if (!presentation) {
    await createOrRefreshPresentation();
    return;
  }
  applyPresentation(presentation);
  if (presentation?.status === "live" && shouldResumeDisplay()) {
    await showDisplay();
  } else if (presentation?.status === "live") {
    setStatus("Presentation is live. Press Show presentation to return to the projector view.");
  }
}

async function createOrRefreshPresentation({ forStart = false } = {}) {
  if (presentation?.status === "closed" && forStart) return;
  if (!presentation) {
    const payload = await request("/api/host/presentation/create", {
      method: "POST",
      body: JSON.stringify({ title: titleInput.value.trim() || "Presentation" }),
    });
    controllerToken = payload.token || "";
    presentation = payload.presentation;
  } else if (presentation.status === "closed") {
    const reopened = await request("/api/host/presentation/reopen", { method: "POST" });
    controllerToken = reopened.token || controllerToken;
    presentation = reopened.presentation;
  }
  if (presentation.status === "ready") {
    const payload = await request("/api/host/presentation/title", {
      method: "POST",
      body: JSON.stringify({ title: titleInput.value.trim() || "Presentation" }),
    });
    controllerToken = payload.token || controllerToken;
    presentation = payload.presentation;
  }
  applyPresentation(presentation);
}

async function uploadSlide(blob, name) {
  const response = await fetch("/api/host/presentation/slides", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": blob.type || "image/png",
      "X-Slide-Name": encodeURIComponent(name),
    },
    body: blob,
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // No body.
  }
  if (!response.ok) {
    throw new Error(payload?.error || `Upload failed with server status ${response.status}.`);
  }
  presentation = payload.presentation;
  controllerToken = payload.token || controllerToken;
  applyPresentation(presentation);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function looksLikeImage(file) {
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "");
}

async function prepareImage(file) {
  const allowed = ["image/png", "image/jpeg", "image/webp"];
  if (allowed.includes(file.type) && file.size <= 25 * 1024 * 1024) return file;
  if (!looksLikeImage(file)) {
    throw new Error(`${file.name} is not a supported image. Use JPG, PNG or WebP.`);
  }
  try {
    const bitmap = await createImageBitmap(file);
    const maxSide = 2000;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("Could not prepare that photo.");
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", {
      type: "image/jpeg",
    });
  } catch {
    throw new Error(
      `${file.name} could not be read. Use JPG, PNG or WebP; HEIC photos may need exporting first.`,
    );
  }
}

async function ensureImageDeck() {
  if (!presentation || presentation.kind !== "rich") return;
  const payload = await request("/api/host/presentation", { method: "DELETE" });
  presentation = payload.presentation;
  controllerToken = payload.token || controllerToken;
  deckReplacedFromRich = true;
  applyPresentation(presentation);
}

async function uploadImage(file) {
  const prepared = await prepareImage(file);
  await ensureImageDeck();
  await uploadSlide(prepared, prepared.name.replace(/\.[^.]+$/, ""));
}

async function uploadPdf(file) {
  if (file.size > 100 * 1024 * 1024) {
    throw new Error(`${file.name} is larger than 100 MB. Split the PDF and try again.`);
  }
  const pdfjs = await import("/vendor/pdfjs/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.mjs";
  const data = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data }).promise;
  let truncated = false;
  try {
    const available = Math.max(0, maxSlides - (presentation?.slides.length || 0));
    const pages = Math.min(pdf.numPages, available);
    if (pages === 0) throw new Error("The deck already has the maximum number of slides.");
    await ensureImageDeck();
    for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
      setStatus(`Converting PDF page ${pageNumber} of ${pages}…`);
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d", { alpha: false });
      await page.render({ canvasContext: context, viewport }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not render a PDF page.");
      await uploadSlide(blob, `${file.name.replace(/\.pdf$/i, "")} — ${pageNumber}`);
    }
    if (pdf.numPages > pages) {
      truncated = true;
    }
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // Already cleaned up.
    }
  }
  return truncated;
}

async function importRichPresentation(file) {
  setStatus(`Preparing PowerPoint slides from ${file.name}…`);
  const response = await fetch("/api/host/presentation/import-rich", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
    },
    body: file,
  });
  const contentType = response.headers.get("content-type") || "";
  let payload = null;
  if (contentType.includes("application/json")) {
    payload = await response.json().catch(() => null);
  }
  if (!response.ok) {
    const error = new Error(payload?.error || `Could not prepare PowerPoint slides from ${file.name}.`);
    error.status = response.status;
    throw error;
  }
  presentation = payload.presentation;
  controllerToken = payload.token || controllerToken;
  applyPresentation(presentation);
}

async function importOfficePresentation(file) {
  if (file.size > 100 * 1024 * 1024) {
    throw new Error(`${file.name} is larger than 100 MB. Split the presentation and try again.`);
  }
  if (RICH_PRESENTATION_RE.test(file.name || "")) {
    try {
      await importRichPresentation(file);
      return { rich: true, truncated: false };
    } catch (error) {
      if (error?.status === 401 || error?.status === 413) throw error;
      // Fall through to the static LibreOffice import.
    }
  }
  setStatus(`Converting ${file.name} to static slides…`);
  const response = await fetch("/api/host/presentation/import-office", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
    },
    body: file,
  });
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    let payload = null;
    if (contentType.includes("application/json")) {
      payload = await response.json().catch(() => null);
    }
    throw new Error(payload?.error || `Could not import ${file.name}.`);
  }
  const pdf = await response.blob();
  const baseName = file.name.replace(/\.[^.]+$/, "") || "Presentation";
  const truncated = await uploadPdf(new File([pdf], `${baseName}.pdf`, { type: "application/pdf" }));
  return { rich: false, truncated: Boolean(truncated) };
}

async function handleFiles(files) {
  if (uploading || !files?.length) return;
  uploading = true;
  fileInput.disabled = true;
  let importedOffice = false;
  let importedRich = false;
  let truncatedDeck = false;
  let endedLiveDeck = false;
  deckReplacedFromRich = false;
  try {
    await createOrRefreshPresentation();
    endedLiveDeck = await closeLivePresentationForEdit();
    for (const file of files) {
      setStatus(`Adding ${file.name} (${file.type || "unknown type"}, ${formatBytes(file.size)})…`);
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name || "")) {
        truncatedDeck = (await uploadPdf(file)) || truncatedDeck;
      } else if (OFFICE_PRESENTATION_RE.test(file.name || "")) {
        const result = await importOfficePresentation(file);
        truncatedDeck = result.truncated || truncatedDeck;
        if (result.rich) importedRich = true;
        else importedOffice = true;
      } else if (looksLikeImage(file)) {
        await uploadImage(file);
      } else {
        throw new Error(
          `${file.name} is not a supported image, PDF, PowerPoint or ODP file. Use JPG, PNG, WebP, PDF, PPTX, PPT or ODP.`,
        );
      }
    }
    const count = presentation.kind === "rich" ? presentation.rich?.slideCount || 0 : presentation.slides.length;
    const readyMessage = `Ready. ${count} slide${count === 1 ? "" : "s"} in the deck.`;
    const notes = [];
    if (endedLiveDeck) notes.push("The live presentation was ended to change the deck.");
    if (importedRich) notes.push("PowerPoint slides ready: animations, embedded video and links play from the projector.");
    if (importedOffice) notes.push("PowerPoint/ODP pages were rendered as static slides; animations and video are not imported yet.");
    if (deckReplacedFromRich && !importedRich) notes.push("The PowerPoint deck was replaced with static slides.");
    if (truncatedDeck) notes.push(`The deck limit is ${maxSlides} slides; extra pages were skipped.`);
    setStatus(notes.length ? `${readyMessage} ${notes.join(" ")}` : readyMessage);
  } catch (error) {
    setStatus(error?.message || "Could not add that file.", { error: true });
  } finally {
    uploading = false;
    fileInput.disabled = false;
    fileInput.value = "";
  }
}

async function removeSlide(slideId) {
  const slide = presentation?.slides?.find((entry) => entry.id === slideId);
  if (slide && !window.confirm(`Remove "${slide.name || "this slide"}" from the deck?`)) return;
  try {
    const payload = await request(`/api/host/presentation/slides/${encodeURIComponent(slideId)}`, {
      method: "DELETE",
    });
    presentation = payload.presentation;
    controllerToken = payload.token || controllerToken;
    applyPresentation(presentation);
  } catch (error) {
    setStatus(error?.message || "Could not remove that slide.", { error: true });
  }
}

function showDisplayControls({ persist = false } = {}) {
  if (!displayBar) return;
  displayBar.classList.add("is-visible");
  clearTimeout(displayControlsTimer);
  displayControlsTimer = null;
  if (!persist) {
    displayControlsTimer = setTimeout(() => {
      displayControlsTimer = null;
      displayBar.classList.remove("is-visible");
    }, 2400);
  }
}

function hideDisplayControls() {
  clearTimeout(displayControlsTimer);
  displayControlsTimer = null;
  displayBar?.classList.remove("is-visible");
}

function handleDisplayPointerMove(event) {
  if (!displayBar || displayView.hidden) return;
  if (displayBar.contains(event.target)) {
    showDisplayControls({ persist: true });
    return;
  }
  const zone = Math.max(132, displayBar.offsetHeight + 72);
  if (event.clientY >= window.innerHeight - zone) showDisplayControls({ persist: true });
  else hideDisplayControls();
}

function applyFitMode() {
  displayView.dataset.fit = fitMode;
  fitButton.textContent = fitMode === "page" ? "Fit width" : "Fit page";
  if (fitMode === "page") displayView.scrollTop = 0;
}

function applyRemoteScroll() {
  if (displayView.hidden) return;
  if (fitMode !== "width") {
    displayView.scrollTop = 0;
    return;
  }
  const max = displayView.scrollHeight - displayView.clientHeight;
  if (max <= 0) return;
  const ratio = Math.min(1, Math.max(0, Number(presentation?.scroll) || 0));
  const target = Math.round(ratio * max);
  if (Math.abs(displayView.scrollTop - target) > 2) {
    displayView.scrollTop = target;
  }
}

async function showDisplay() {
  hideDisplayControls();
  if (presentation?.status === "live") {
    try {
      const payload = await request("/api/host/presentation/start", { method: "POST" });
      presentation = payload.presentation || presentation;
      controllerToken = payload.token || controllerToken;
      applyPresentation(presentation);
    } catch (error) {
      if (error?.status === 401) return;
      // Keep showing the local deck if the refresh fails transiently.
    }
  }
  rememberDisplay(true);
  setupView.hidden = true;
  authView.hidden = true;
  displayView.hidden = false;
  applyFitMode();
  renderDisplay();
  refreshDisplayState();
  startDisplayPolling();
}

function startDisplayPolling() {
  if (!stateTimer) stateTimer = setInterval(refreshDisplayState, 350);
}

function hideDisplayLocally() {
  hideDisplayControls();
  if (displayView.hidden) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  rememberDisplay(false);
  stopDisplayPolling();
  displayView.hidden = true;
  setupView.hidden = false;
  applyPresentation(presentation);
  setStatus("Presentation is live. Press Show presentation to return.");
}

async function refreshDisplayState() {
  if (displayRefreshBusy) return;
  displayRefreshBusy = true;
  try {
    const payload = await request("/api/host/state");
    const incomingRev = Number(payload.rev) || 0;
    if (incomingRev && incomingRev < lastDisplayRev) return;
    if (incomingRev) lastDisplayRev = incomingRev;
    const now = Number(payload.state?.now);
    if (Number.isFinite(now)) serverOffset = now - Date.now();
    setProjectorConnection("online", "Projector");
    presentation = payload.state?.presentation || null;
    round = payload.state?.round || null;
    survey = payload.state?.survey || null;
    interaction = payload.state?.interaction || null;
    if (presentation) {
      fitMode = presentation.fitMode === "page" ? "page" : "width";
      applyFitMode();
    }
    if (presentation?.status === "closed") {
      round = null;
      survey = null;
      showThanks();
      return;
    }
    if (!presentation || presentation.status !== "live") {
      rememberDisplay(false);
      stopDisplayPolling();
      displayView.hidden = true;
      setupView.hidden = false;
      round = null;
      survey = null;
      applyPresentation(presentation);
      return;
    }
    updateHeaderActions();
    renderDisplay();
  } catch (error) {
    if (error?.status === 401) return;
    setProjectorConnection("offline", "Reconnecting");
    // Keep the last slide visible if the network blips.
  } finally {
    displayRefreshBusy = false;
  }
}

function setDisplayBarMode(mode) {
  const interaction = mode !== "slides";
  displayView.classList.toggle("is-interaction", interaction);
  displayView.dataset.mode = mode;
  prevButton.hidden = interaction;
  nextButton.hidden = interaction;
  rotateButton.hidden = interaction;
  fitButton.hidden = interaction;
  if (interaction) {
    displayLabel.textContent =
      mode === "hands"
        ? `${presentation?.title || "Presentation"} · Live hands`
        : mode === "survey"
          ? `${presentation?.title || "Presentation"} · Survey`
          : `${presentation?.title || "Presentation"} · Poll`;
  }
}

function renderPollOptions(activeRound) {
  interactionOptions.replaceChildren();
  for (const [index, option] of (activeRound.options || []).entries()) {
    const item = document.createElement("div");
    item.className = "present-option";
    item.dataset.color = option.color || "lime";
    item.style.setProperty("--i", String(index));
    const key = document.createElement("span");
    key.className = "present-option-key";
    key.textContent = String.fromCharCode(65 + index);
    const label = document.createElement("span");
    label.className = "present-option-label";
    label.textContent = option.label;
    item.append(key, label);
    interactionOptions.append(item);
  }
}

function renderPollResults(activeRound) {
  interactionResults.replaceChildren();
  const results = activeRound.results;
  if (!results) return;
  const tieWinner = activeRound.tieBreak?.status === "done" ? activeRound.tieBreak.winnerOptionId : null;
  const winners = new Set(tieWinner ? [tieWinner] : results.winners || []);
  const ordered = [...(results.options || [])].sort((a, b) => b.count - a.count);
  interactionResults.classList.toggle("is-many", ordered.length > 2);
  for (const [index, option] of ordered.entries()) {
    const row = document.createElement("div");
    row.className = "present-result";
    row.dataset.color = option.color || "lime";
    row.classList.toggle("is-winner", winners.has(option.optionId));
    const top = document.createElement("div");
    top.className = "present-result-top";
    const rank = document.createElement("span");
    rank.className = "present-result-rank";
    rank.textContent = String(index + 1).padStart(2, "0");
    const label = document.createElement("span");
    label.className = "present-result-label";
    label.textContent = option.label;
    const percent = document.createElement("span");
    percent.className = "present-result-percent";
    percent.textContent = `${option.percent}%`;
    const count = document.createElement("span");
    count.className = "present-result-count";
    count.textContent = `${formatVoteCount(option.count)} ${pluralize(option.count, "vote")}`;
    top.append(rank, label, percent, count);
    const track = document.createElement("div");
    track.className = "present-result-track";
    const fill = document.createElement("span");
    fill.style.width = `${option.percent}%`;
    track.append(fill);
    row.append(top, track);
    interactionResults.append(row);
  }
}

function renderRound(activeRound) {
  const isHands = activeRound.mode === "hands";
  const closed = activeRound.status === "closed";
  const revealed = activeRound.status === "revealed";
  interactionChip.classList.toggle("live-chip--warm", closed);
  interactionState.textContent = isHands
    ? closed
      ? "Hands closed"
      : "Hands live"
    : revealed
      ? "Results"
      : "Voting live";
  interactionMeta.textContent = activeRound.title || presentation?.title || "Room Check";
  interactionQuestion.textContent = activeRound.question || "";
  interactionQuestion.classList.toggle("is-long", (activeRound.question || "").length > 68);
  interactionCount.textContent = formatVoteCount(
    isHands ? activeRound.raisedCount || 0 : activeRound.totalVotes || 0,
  );
  interactionCountLabel.textContent = isHands
    ? closed
      ? "hands raised"
      : "hands up"
    : "votes in";
  interactionDetail.textContent = isHands
    ? closed
      ? "round closed"
      : "updates instantly"
    : `${activeRound.options?.length || 0} ${pluralize(activeRound.options?.length || 0, "answer")}`;
  interactionLede.textContent = isHands
    ? closed
      ? "Hands are down. This is the final count."
      : "Raise a hand on your phone. Put it down anytime."
    : revealed
      ? "The room has spoken."
      : "Vote on your phone. Results appear here when the host reveals them.";
  interactionOptions.hidden = isHands || revealed;
  interactionResults.hidden = isHands || !revealed;
  interactionCustom.hidden = true;
  if (!isHands && !revealed && activeRound.endsAt) {
    const remaining = Math.max(0, activeRound.endsAt - (Date.now() + serverOffset));
    const total = Math.ceil(remaining / 1000);
    interactionTimer.hidden = false;
    interactionTimer.textContent = remaining
      ? `Closes in ${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
      : "Time is up";
  } else {
    interactionTimer.hidden = true;
    interactionTimer.textContent = "";
  }
  if (!isHands && !revealed) renderPollOptions(activeRound);
  if (!isHands && revealed) renderPollResults(activeRound);
}

function renderSurvey(activeSurvey) {
  const closed = activeSurvey.status === "closed";
  interactionChip.classList.toggle("live-chip--warm", closed);
  interactionState.textContent = closed ? "Survey closed" : "Survey live";
  interactionMeta.textContent = activeSurvey.title || presentation?.title || "Room Check";
  interactionQuestion.textContent = activeSurvey.title || "Survey";
  interactionLede.textContent = closed
    ? "The survey is closed. Results are on the host screen."
    : "Answer on your phone. The host will close the survey.";
  interactionCount.textContent = String(activeSurvey.questions?.length || 0);
  interactionCountLabel.textContent = "questions";
  interactionDetail.textContent = closed ? "finished" : "in progress";
  interactionOptions.hidden = true;
  interactionResults.hidden = true;
  interactionCustom.hidden = true;
}

function sendRichMessage(payload) {
  if (!richFrame?.contentWindow) return;
  richFrame.contentWindow.postMessage({ type: "roomcheck-rich", ...payload }, "*");
}

function pauseRichMedia() {
  if (richFrame?.hidden) return;
  sendRichMessage({ action: "pause" });
}

function ensureRichFrame() {
  if (!presentation || presentation.kind !== "rich") return;
  const id = presentation.id || "";
  const token = controllerToken || "";
  const version = String(presentation.rich?.version || "1");
  if (
    !id ||
    (richFrame.dataset.richId === id &&
      richFrame.dataset.richToken === token &&
      richFrame.dataset.richVersion === version)
  ) {
    return;
  }
  richFrame.dataset.richId = id;
  richFrame.dataset.richToken = token;
  richFrame.dataset.richVersion = version;
  richFrame.dataset.loaded = "0";
  richLastSyncKey = "";
  richLastTick = Math.max(
    Number(presentation.rich?.tick) || 0,
    ...(Array.isArray(presentation.richCommands) ? presentation.richCommands : []).map((entry) => Number(entry?.tick) || 0),
  );
  richFrame.src = `/api/presentation/rich/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}&v=${encodeURIComponent(version)}`;
}

function handleRichCommand() {
  const rich = presentation?.rich;
  if (!rich) return;
  const commands = Array.isArray(presentation.richCommands)
    ? presentation.richCommands
    : presentation.richCommand
      ? [presentation.richCommand]
      : [];
  if (!commands.length || richFrame.dataset.loaded !== "1") return;
  const pending = commands
    .filter((command) => Number(command?.tick) > richLastTick)
    .sort((a, b) => Number(a.tick) - Number(b.tick));
  for (const command of pending) {
    richLastTick = Math.max(richLastTick, Number(command.tick) || 0);
    if (command.action === "next" || command.action === "prev") {
      sendRichMessage({ action: command.action });
    } else if (command.action === "goto") {
      sendRichMessage({
        action: "goto",
        index: Number(command.index) || 0,
        instant: Boolean(command.instant),
      });
    } else if (command.action === "activate") {
      sendRichMessage({
        action: "activate",
        itemId: String(command.itemId || ""),
        ...(command.mediaAction ? { mediaAction: String(command.mediaAction) } : {}),
        ...(command.value !== undefined ? { value: command.value } : {}),
      });
    }
  }
}

async function syncRichState(index, step, steps, actions, notes) {
  if (!presentation || presentation.kind !== "rich") return;
  try {
    const payload = await request("/api/presentation/rich/sync", {
      method: "POST",
      body: JSON.stringify({ index, step, steps, actions, notes }),
    });
    if (payload?.presentation) {
      presentation = payload.presentation;
      renderDisplay();
    }
  } catch {
    // The next frame will report the state again.
  }
}

richFrame?.addEventListener("load", () => {
  if (!richFrame.src.includes("/api/presentation/rich/")) return;
  richFrame.dataset.loaded = "1";
  sendRichMessage({ action: "goto", index: presentation?.currentIndex || 0, instant: true });
  sendRichMessage({ action: "state" });
  handleRichCommand();
});

window.addEventListener("message", (event) => {
  if (!richFrame || event.source !== richFrame.contentWindow) return;
  const data = event.data;
  if (data && data.type === "roomcheck-rich-pointer") {
    if (presentation?.kind !== "rich") return;
    if (data.near) showDisplayControls({ persist: true });
    else hideDisplayControls();
    return;
  }
  if (!data || data.type !== "roomcheck-rich-state") return;
  if (!presentation || presentation.kind !== "rich") return;
  if (richFrame.dataset.loaded !== "1") return;
  const index = Math.max(0, Math.floor(Number(data.slide) || 0));
  const step = Math.max(0, Math.floor(Number(data.step) || 0));
  const steps = Number.isFinite(Number(data.steps)) ? Math.max(0, Math.floor(Number(data.steps))) : 0;
  const actions = Array.isArray(data.actions) ? data.actions : [];
  const notes = typeof data.notes === "string" ? data.notes : "";
  const key = `${index}:${step}:${steps}:${JSON.stringify(actions)}:${notes}`;
  if (key === richLastSyncKey) return;
  richLastSyncKey = key;
  syncRichState(index, step, steps, actions, notes);
});

function renderDisplay() {
  if (!presentation) return;
  applyFitMode();
  const view = presentation.activeView || "slides";
  const activeRound = view === "poll" || view === "hands" ? round : null;
  const activeSurvey = view === "survey" ? survey : null;
  if (activeRound) {
    pauseRichMedia();
    if (richFrame) richFrame.hidden = true;
    slideWrap.hidden = true;
    noSlidesView.hidden = true;
    interactionView.hidden = false;
    setDisplayBarMode(activeRound.mode === "hands" ? "hands" : "poll");
    renderRound(activeRound);
    return;
  }
  if (activeSurvey) {
    pauseRichMedia();
    if (richFrame) richFrame.hidden = true;
    slideWrap.hidden = true;
    noSlidesView.hidden = true;
    interactionView.hidden = false;
    setDisplayBarMode("survey");
    renderSurvey(activeSurvey);
    return;
  }

  interactionView.hidden = true;
  slideWrap.hidden = false;
  setDisplayBarMode("slides");
  if (presentation.kind === "rich") {
    displaySlide.hidden = true;
    noSlidesView.hidden = true;
    richFrame.hidden = false;
    ensureRichFrame();
    const count = Math.max(1, Number(presentation.rich?.slideCount) || 1);
    const index = Math.min(Math.max(Number(presentation.currentIndex) || 0, 0), count - 1);
    const step = Number(presentation.rich?.step) || 0;
    const steps = presentation.rich?.steps;
    displayLabel.textContent = `${presentation.title || "Presentation"} · ${index + 1} / ${count}`;
    rotateButton.disabled = true;
    fitButton.disabled = true;
    prevButton.disabled = index === 0 && step <= 0;
    nextButton.disabled = index >= count - 1 && steps !== null && step >= steps;
    handleRichCommand();
    return;
  }
  if (richFrame) richFrame.hidden = true;
  if (!presentation.slides?.length) {
    displaySlide.hidden = true;
    noSlidesView.hidden = false;
    displayLabel.textContent = `${presentation.title || "Presentation"} · No slides`;
    prevButton.disabled = true;
    nextButton.disabled = true;
    rotateButton.disabled = true;
    fitButton.disabled = false;
    return;
  }
  fitButton.disabled = false;
  displaySlide.hidden = false;
  noSlidesView.hidden = true;
  const index = Math.min(
    Math.max(Number(presentation.currentIndex) || 0, 0),
    presentation.slides.length - 1,
  );
  const slide = presentation.slides[index];
  if (displaySlide.dataset.slideId !== slide.id) {
    displaySlide.dataset.slideId = slide.id;
    displaySlide.src = slide.src;
  }
  displaySlide.alt = slide.name || `Slide ${index + 1}`;
  displaySlide.style.transform = `rotate(${Number(slide.rotation) || 0}deg)`;
  displayLabel.textContent = `${presentation.title || "Presentation"} · ${index + 1} / ${presentation.slides.length}`;
  prevButton.disabled = index === 0;
  nextButton.disabled = index >= presentation.slides.length - 1;
  requestAnimationFrame(applyRemoteScroll);
}

function stopDisplayPolling() {
  clearInterval(stateTimer);
  stateTimer = null;
}

async function control(action, index, nextFitMode) {
  if (controlBusy) return;
  controlBusy = true;
  try {
    const payload = await request("/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action, index, fitMode: nextFitMode }),
    });
    const incomingRev = Number(payload.rev) || 0;
    if (incomingRev) lastDisplayRev = Math.max(lastDisplayRev, incomingRev);
    presentation = payload.presentation;
    if (presentation?.fitMode) {
      fitMode = presentation.fitMode === "page" ? "page" : "width";
      applyFitMode();
    }
    renderDisplay();
  } catch (error) {
    setStatus(error?.message || "Could not control the presentation.");
  } finally {
    controlBusy = false;
  }
}

async function startPresentation() {
  try {
    await createOrRefreshPresentation({ forStart: true });
    const payload = await request("/api/host/presentation/start", { method: "POST" });
    presentation = payload.presentation;
    controllerToken = payload.token || controllerToken;
    applyPresentation(presentation);
    await showDisplay();
  } catch (error) {
    setStatus(error?.message || "Could not start the presentation.", { error: true });
  }
}

async function endPresentationSession() {
  if (presentation?.status !== "live") {
    allowUnload = true;
    location.href = "/interactions";
    return;
  }
  if (!window.confirm("End the presentation and show the thank-you screen?")) return;
  try {
    await request("/api/host/presentation/close", { method: "POST" });
  } catch (error) {
    setStatus(error?.message || "Could not end the presentation.", { error: true });
    return;
  }
  presentation = { ...presentation, status: "closed" };
  showThanks();
}

async function endSession() {
  if (endSessionButton.hidden) return;
  const liveInteraction =
    presentation?.status === "live" &&
    Boolean(round?.status === "open" || survey?.status === "open");
  const liveSurvey = presentation?.status === "live" && survey?.status === "open";
  if (
    !window.confirm(
      liveSurvey
        ? "End the interaction? The survey closes and the audience sees the results on /join."
        : liveInteraction
          ? "End the interaction? The audience will return to the presentation screen."
          : "End the current session? The audience will see the thank-you screen.",
    )
  ) {
    return;
  }
  try {
    if (liveSurvey) {
      await request("/api/host/survey/close", { method: "POST" });
      await refreshDisplayState();
      setStatus("Survey closed. Results are on the audience screens.");
      return;
    }
    if (liveInteraction) {
      await request("/api/presentation/interaction/end", { method: "POST" });
      await refreshDisplayState();
      setStatus("Interaction ended. The presentation is still live.");
      return;
    }
    await request("/api/host/end-room", { method: "POST" });
  } catch (error) {
    setStatus(error?.message || "Could not end the session.", { error: true });
    return;
  }
  showThanks();
}

async function stopPresentation() {
  try {
    await request("/api/host/presentation/close", { method: "POST" });
    rememberDisplay(false);
    stopDisplayPolling();
    displayView.hidden = true;
    setupView.hidden = false;
    await refreshPresentation();
  } catch (error) {
    setStatus(error?.message || "Could not close the presentation.", { error: true });
  }
}

async function closeLivePresentationForEdit() {
  if (!presentation || presentation.status !== "live") return false;
  const payload = await request("/api/host/presentation/close", { method: "POST" });
  presentation = payload.presentation || presentation;
  controllerToken = payload.token || controllerToken;
  applyPresentation(presentation);
  return true;
}

async function discardPresentation() {
  const live = presentation?.status === "live";
  const message = live
    ? "This presentation is live. End it and discard the deck? The slides will be deleted."
    : "Discard this deck? The slides will be deleted.";
  if (!window.confirm(message)) return;
  try {
    const endedLive = await closeLivePresentationForEdit();
    const payload = await request("/api/host/presentation", { method: "DELETE" });
    presentation = payload.presentation;
    controllerToken = payload.token || controllerToken;
    applyPresentation(presentation);
    setStatus(
      endedLive
        ? "Live presentation ended. Deck discarded and the controller link is still active."
        : "Deck discarded. The controller link is still active; add slides or start a session.",
    );
  } catch (error) {
    setStatus(error?.message || "Could not discard the deck.", { error: true });
  }
}

pickButton.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => handleFiles(Array.from(fileInput.files || [])));
copyController.addEventListener("click", async () => {
  const url = qrUrl.dataset.url || "";
  if (!url) return;
  if (await copyText(url)) {
    flashCopied(copyController, "Controller link copied");
  } else {
    setStatus("Could not copy the controller link.");
  }
});
newController.addEventListener("click", async () => {
  if (!presentation?.id) return;
  newController.disabled = true;
  try {
    const payload = await request("/api/host/presentation/token", { method: "POST" });
    controllerToken = payload.token || "";
    applyPresentation(payload.presentation);
    setStatus("New controller link ready. Old controller links no longer work.");
  } catch (error) {
    setStatus(error?.message || "Could not create a new controller link.", { error: true });
  } finally {
    newController.disabled = false;
  }
});
copyAudience.addEventListener("click", async () => {
  if (!audienceJoinUrl) return;
  if (await copyText(audienceJoinUrl)) {
    flashCopied(copyAudience, "Audience link copied");
  } else {
    setStatus("Could not copy the audience link.");
  }
});

function flashCopied(button, message) {
  const original = button.getAttribute("aria-label");
  button.setAttribute("aria-label", message);
  setTimeout(() => {
    if (button.getAttribute("aria-label") === message) {
      button.setAttribute("aria-label", original || "");
    }
  }, 2000);
}
titleInput.addEventListener("input", () => scheduleTitleSave());
titleInput.addEventListener("change", () => {
  clearTimeout(titleSaveTimer);
  titleSaveTimer = null;
  void savePresentationTitle();
});
titleInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    titleInput.blur();
  }
});
startButton.addEventListener("click", startPresentation);
resumeButton.addEventListener("click", showDisplay);
stopPresentationButton.addEventListener("click", endPresentationSession);
discardButton.addEventListener("click", discardPresentation);
prevButton.addEventListener("click", () => control("prev"));
nextButton.addEventListener("click", () => control("next"));
rotateButton.addEventListener("click", () => control("rotate"));
fitButton.addEventListener("click", () => {
  const next = fitMode === "page" ? "width" : "page";
  control("fit", undefined, next);
});
displaySlide.addEventListener("load", () => requestAnimationFrame(applyRemoteScroll));
displayView.addEventListener("pointermove", handleDisplayPointerMove);
displayView.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "mouse") showDisplayControls();
});
displayView.addEventListener("pointerleave", hideDisplayControls);
displayBar?.addEventListener("pointerenter", () => showDisplayControls({ persist: true }));
displayBar?.addEventListener("pointerleave", hideDisplayControls);
displayBar?.addEventListener("focusin", () => showDisplayControls({ persist: true }));
displayBar?.addEventListener("focusout", () => {
  setTimeout(() => {
    if (displayBar.contains(document.activeElement) || displayBar.matches(":hover")) return;
    hideDisplayControls();
  }, 150);
});
backButton.addEventListener("click", hideDisplayLocally);
stopButton.addEventListener("click", endPresentationSession);
endPresentationButton.addEventListener("click", endPresentationSession);
endSessionButton.addEventListener("click", endSession);
function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    document.documentElement.requestFullscreen().catch(() => {});
  }
}
fullscreenButton.addEventListener("click", toggleFullscreen);
headerFullscreenButton.addEventListener("click", toggleFullscreen);
lockButton.addEventListener("click", async () => {
  try {
    await request("/api/host/logout", { method: "POST" });
  } catch {
    // Lock the UI regardless.
  }
  allowUnload = true;
  location.href = "/interactions";
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !displayView.hidden) {
    if (document.fullscreenElement) return;
    event.preventDefault();
    hideDisplayLocally();
    return;
  }
  if (displayView.hidden) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable) {
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "ArrowLeft") control("prev");
  if (event.key === "ArrowRight") control("next");
});

window.addEventListener("beforeunload", (event) => {
  stopDisplayPolling();
  if (!allowUnload && presentation?.status === "live") {
    event.preventDefault();
    event.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    stopDisplayPolling();
    return;
  }
  if (!displayView.hidden) {
    refreshDisplayState();
    startDisplayPolling();
  }
});

async function init() {
  await loadTheme();
  applyFitMode();
  try {
    const config = await request("/api/config");
    if (config?.joinUrl) controllerBase = new URL(config.joinUrl).origin;
    applyAudienceConfig(config);
  } catch {
    applyAudienceConfig(null);
    // Fall back to the current origin.
  }
  try {
    const auth = await request("/api/host/me");
    if (!auth.authed) {
      authView.hidden = false;
      return;
    }
    await refreshPresentation();
    if (displayView.hidden) setupView.hidden = false;
  } catch {
    authView.hidden = false;
  } finally {
    if (loadingView) loadingView.hidden = true;
  }
}

init();
