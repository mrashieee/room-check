/*
 * Room Check — presentation lifecycle and slide storage
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { convert } from "pptx2html";
import {
  LIBREOFFICE_TIMEOUT_MS,
  LIMITS,
  PRESENTATION_DIR,
  PRESENTATION_MAX_SLIDES,
  PRESENTATION_OFFICE_EXTENSIONS,
  PRESENTATION_OFFICE_MAX_BYTES,
  PRESENTATION_RETENTION_DAYS,
  PRESENTATION_RICH_MAX_HTML_BYTES,
  PRESENTATION_SLIDE_MAX_BYTES,
} from "./config.mjs";
import { cleanString, presentationSlidePath } from "./domain.mjs";
import { HttpError } from "./errors.mjs";
import { scheduleSave } from "./persistence.mjs";
import { broadcastState } from "./events.mjs";
import { clearInteractionTimers } from "./interactions.mjs";
import { state } from "./runtime.mjs";

const RICH_PRESENTATION_EXTENSIONS = new Set([".pptx", ".pptm", ".ppsx", ".potx"]);
const RICH_LINK_JUMPS = new Set([
  "nextslide",
  "previousslide",
  "firstslide",
  "lastslide",
  "lastslideviewed",
  "endshow",
]);
const RICH_ACTION_MAX_ITEMS = 40;
const RICH_NOTES_MAX_CHARS = 8000;
const RICH_BRIDGE_START = "<!-- roomcheck-rich-bridge:v3:start -->";
const RICH_BRIDGE_END = "<!-- roomcheck-rich-bridge:v3:end -->";

function sanitizeRichNotes(raw) {
  if (typeof raw !== "string") return "";
  const notes = raw.replace(/\r\n?/g, "\n").trim();
  if (!notes) return "";
  return notes.length > RICH_NOTES_MAX_CHARS
    ? notes.slice(0, RICH_NOTES_MAX_CHARS - 1) + "…"
    : notes;
}

function sanitizeRichActions(raw, slideCount) {
  if (!Array.isArray(raw)) return [];
  const actions = [];
  for (const entry of raw.slice(0, RICH_ACTION_MAX_ITEMS)) {
    if (!entry || typeof entry !== "object") continue;
    const id = cleanString(entry.id, 80);
    const kind = entry.kind;
    if (!id || !["link", "media", "trigger"].includes(kind)) continue;
    const label =
      cleanString(entry.label, 90) ||
      (kind === "link" ? "Link" : kind === "media" ? "Media" : "Animation");
    if (kind === "link") {
      const linkType = ["external", "slide", "jump"].includes(entry.linkType) ? entry.linkType : "";
      if (linkType === "external") {
        const url = typeof entry.url === "string" ? entry.url.trim() : "";
        if (!url || url.length > 500 || !/^(https?:|mailto:|tel:)/i.test(url)) continue;
        actions.push({ id, kind, label, linkType, url });
      } else if (linkType === "slide") {
        const slide = Math.floor(Number(entry.slide));
        if (!Number.isInteger(slide) || slide < 0 || slide >= slideCount) continue;
        actions.push({ id, kind, label, linkType, slide });
      } else if (linkType === "jump") {
        const jump = typeof entry.jump === "string" ? entry.jump : "";
        if (!RICH_LINK_JUMPS.has(jump)) continue;
        actions.push({ id, kind, label, linkType, jump });
      }
    } else if (kind === "media") {
      const media = entry.media === "audio" ? "audio" : "video";
      const durationNum = Number(entry.duration);
      const duration =
        Number.isFinite(durationNum) && durationNum >= 0
          ? Math.min(86400, Math.round(durationNum * 10) / 10)
          : null;
      const currentTimeNum = Number(entry.currentTime);
      const currentTime =
        Number.isFinite(currentTimeNum) && currentTimeNum >= 0
          ? Math.min(86400, Math.round(currentTimeNum * 10) / 10)
          : 0;
      const volumeNum = Number(entry.volume);
      const volume = Number.isFinite(volumeNum)
        ? Math.min(1, Math.max(0, Math.round(volumeNum * 100) / 100))
        : 1;
      actions.push({
        id,
        kind,
        label,
        media,
        playing: Boolean(entry.playing),
        duration,
        currentTime,
        muted: Boolean(entry.muted),
        volume,
      });
    } else {
      const triggerIndex = Math.floor(Number(entry.triggerIndex));
      if (!Number.isInteger(triggerIndex) || triggerIndex < 0 || triggerIndex > 200) continue;
      actions.push({ id, kind, label, triggerIndex });
    }
    if (actions.length >= RICH_ACTION_MAX_ITEMS) break;
  }
  return actions;
}

export function presentationDirFor(presentationId) {
  return path.join(PRESENTATION_DIR, presentationId);
}

export function richHtmlPath(presentationId) {
  return path.join(presentationDirFor(presentationId), "rich.html");
}

function queueRichCommand(presentation, command) {
  const tick = (Number(presentation.richTick) || 0) + 1;
  presentation.richTick = tick;
  const entry = { tick, ...command };
  const list = Array.isArray(presentation.richCommands) ? presentation.richCommands.slice(-99) : [];
  list.push(entry);
  presentation.richCommands = list;
  presentation.richCommand = entry;
  return entry;
}

function resetRichState(presentation, { keepTick = false } = {}) {
  if (!keepTick) presentation.richTick = 0;
  presentation.richStep = 0;
  presentation.richSteps = null;
  presentation.richCommand = null;
  presentation.richCommands = [];
  presentation.richActions = [];
  presentation.richNotes = "";
}

function richBridgeScript() {
  return `<script>
(function () {
  var pending = [];
  function player() {
    return window.pptxPlayer || null;
  }
  function clean(value, max) {
    var text = String(value || "").trim().replace(/[ \\t\\r\\n]+/g, " ");
    if (text.length > max) text = text.slice(0, max - 1) + "…";
    return text;
  }
  function currentSection(active) {
    if (!active || !active.sections || active.cur < 0) return null;
    return active.sections[active.cur] || null;
  }
  function elementLabel(el, fallback) {
    var text = el ? clean(el.textContent, 90) : "";
    if (!text && el && el.closest) {
      var host = el.closest("[data-name]");
      if (host) {
        text = clean(host.textContent, 90) || clean(host.getAttribute("data-name"), 90);
      }
    }
    if (!text && el && el.parentElement) {
      var parent = el.parentElement.closest ? el.parentElement.closest("[data-name]") : null;
      if (parent) text = clean(parent.getAttribute("data-name"), 90);
      else text = clean(el.parentElement.textContent, 90);
    }
    if (!text && el) text = clean(el.getAttribute("title") || el.getAttribute("aria-label"), 90);
    return text || fallback;
  }
  function safeUrl(url) {
    var value = String(url || "").trim();
    return /^(https?:|mailto:|tel:)/i.test(value) ? value.slice(0, 500) : "";
  }
  function jumpLabel(jump) {
    var labels = {
      nextslide: "Next slide",
      previousslide: "Previous slide",
      firstslide: "First slide",
      lastslide: "Last slide",
      lastslideviewed: "Last slide viewed",
      endshow: "End show"
    };
    return labels[jump] || "Slide action";
  }
  function collectItems() {
    var active = player();
    var section = currentSection(active);
    var items = [];
    var refs = {};
    if (!active || !section) return { items: items, refs: refs };
    var prefix = "s" + active.cur + ":";
    var anchors = section.querySelectorAll("a[href], a[data-slide], a[data-jump]");
    var linkIndex = 0;
    for (var i = 0; i < anchors.length; i += 1) {
      var a = anchors[i];
      if (!a.getAttribute("href") && a.dataset.slide === undefined && !a.dataset.jump) continue;
      var id = prefix + "link:" + linkIndex;
      var item = null;
      if (a.dataset.slide !== undefined && a.dataset.slide !== "") {
        var target = Number(a.dataset.slide);
        if (Number.isInteger(target) && target >= 0) {
          item = { id: id, kind: "link", label: elementLabel(a, "Go to slide " + (target + 1)), linkType: "slide", slide: target };
          refs[id] = { kind: "slide", element: a, slide: target };
        }
      } else if (a.dataset.jump) {
        var jump = String(a.dataset.jump);
        item = { id: id, kind: "link", label: elementLabel(a, jumpLabel(jump)), linkType: "jump", jump: jump };
        refs[id] = { kind: "jump", element: a, jump: jump };
      } else {
        var url = safeUrl(a.getAttribute("href"));
        if (url) {
          item = { id: id, kind: "link", label: elementLabel(a, "Open link " + (linkIndex + 1)), linkType: "external", url: url };
          refs[id] = { kind: "external", element: a, url: url };
        }
      }
      if (item) {
        items.push(item);
        linkIndex += 1;
      }
    }
    var mediaNodes = section.querySelectorAll(".pp-media");
    var mediaIndex = 0;
    for (var m = 0; m < mediaNodes.length; m += 1) {
      var node = mediaNodes[m];
      var media = node.querySelector("video,audio");
      if (!media) continue;
      var mediaKind = node.getAttribute("data-media") || (media.tagName.toLowerCase() === "audio" ? "audio" : "video");
      var rawMediaName = clean(node.getAttribute("data-name"), 60);
      if (!rawMediaName || /^(Movie|Video|Audio|Media)[ ]*[0-9]+$/i.test(rawMediaName)) rawMediaName = "";
      var mediaLabel = rawMediaName || ((mediaKind === "audio" ? "Audio " : "Video ") + (mediaIndex + 1));
      var duration = Number(media.duration);
      var durationValue = Number.isFinite(duration) && duration > 0 ? Math.round(duration * 10) / 10 : null;
      var mediaId = prefix + "media:" + mediaIndex;
      var currentTime = Number(media.currentTime);
      var currentTimeValue = Number.isFinite(currentTime) && currentTime > 0 ? Math.round(currentTime * 10) / 10 : 0;
      var volume = Number(media.volume);
      var volumeValue = Number.isFinite(volume) ? Math.round(volume * 100) / 100 : 1;
      items.push({
        id: mediaId,
        kind: "media",
        label: mediaLabel,
        media: mediaKind === "audio" ? "audio" : "video",
        playing: !media.paused && !media.ended,
        duration: durationValue,
        currentTime: currentTimeValue,
        muted: Boolean(media.muted),
        volume: volumeValue
      });
      refs[mediaId] = { kind: "media", element: media };
      mediaIndex += 1;
    }
    var timing = active.slideData && active.slideData.timing;
    var triggers = (timing && timing.triggers) || [];
    for (var t = 0; t < triggers.length; t += 1) {
      var trigger = triggers[t];
      var triggerId = prefix + "trigger:" + t;
      var shape = null;
      try {
        var esc = String(trigger.spid || "").replace(/["\\\\]/g, "");
        shape = section.querySelector('.pp-el[data-layer="slide"][data-spid="' + esc + '"]');
      } catch (error) {}
      var triggerLabel = shape ? elementLabel(shape, "") : "";
      if (!triggerLabel) triggerLabel = "Animation trigger " + (t + 1);
      items.push({ id: triggerId, kind: "trigger", label: triggerLabel, triggerIndex: t });
      refs[triggerId] = { kind: "trigger", triggerIndex: t };
    }
    return { items: items, refs: refs };
  }
  function activate(itemId, mediaAction, value) {
    var active = player();
    if (!active) throw new Error("player_not_ready");
    var collected = collectItems();
    var ref = collected.refs[String(itemId || "")];
    if (!ref) throw new Error("item_not_found");
    if (ref.kind === "slide" || ref.kind === "jump") {
      if (typeof active.handleLink === "function") {
        active.handleLink(ref.element, { preventDefault: function () {}, stopPropagation: function () {} });
      } else if (ref.kind === "slide") {
        active.goto(ref.slide);
      }
      return;
    }
    if (ref.kind === "external") {
      var win = window.open(ref.url, "_blank");
      if (win) {
        try { win.opener = null; } catch (error) {}
      } else {
        throw new Error("popup_blocked");
      }
      return;
    }
    if (ref.kind === "media") {
      var media = ref.element;
      var command = String(mediaAction || "toggle");
      if (command === "seek") {
        var time = Number(value);
        if (Number.isFinite(time)) {
          var duration = Number(media.duration);
          var upper = Number.isFinite(duration) && duration > 0 ? duration : time;
          media.currentTime = Math.max(0, Math.min(upper, time));
        }
      } else if (command === "mute") {
        media.muted = Boolean(value);
      } else if (command === "volume") {
        var level = Number(value);
        if (Number.isFinite(level)) {
          media.volume = Math.max(0, Math.min(1, level));
          if (media.volume > 0 && media.muted) media.muted = false;
        }
      } else if (media.paused || media.ended) {
        var result = media.play();
        if (result && typeof result.catch === "function") result.catch(function () {});
      } else {
        media.pause();
      }
      return;
    }
    if (ref.kind === "trigger" && typeof active.fireTrigger === "function") {
      active.fireTrigger(ref.triggerIndex);
    }
  }
  function apply(data) {
    var active = player();
    if (!active) return false;
    if (data.action === "next") active.next();
    else if (data.action === "prev") active.prev();
    else if (data.action === "goto") active.goto(Number(data.index) || 0, { instant: Boolean(data.instant) });
    else if (data.action === "pause") {
      for (var media of document.querySelectorAll("video,audio")) {
        try { media.pause(); } catch (error) {}
      }
    } else if (data.action === "activate") {
      activate(data.itemId, data.mediaAction, data.value);
    }
    return true;
  }
  function slideNotes(active) {
    var notes = active && active.slideData && active.slideData.notes;
    if (typeof notes !== "string") return "";
    var text = notes.replace(/\\r\\n?/g, "\\n").trim();
    if (text.length > 8000) text = text.slice(0, 7999) + "…";
    return text;
  }
  function state() {
    var active = player();
    if (!active) return null;
    var current = active.state();
    var order = typeof active.order === "function" ? active.order() : [];
    var visible = order.indexOf(current.slide);
    var collected = collectItems();
    return {
      slide: current.slide,
      visibleIndex: visible >= 0 ? visible : 0,
      step: current.step,
      steps: current.steps,
      running: current.running,
      actions: collected.items,
      notes: slideNotes(active)
    };
  }
  function setupAnimatedGifs() {
    var images = document.querySelectorAll("svg image");
    for (var i = 0; i < images.length; i += 1) {
      var node = images[i];
      var href = node.getAttribute("href") || node.getAttribute("xlink:href") || "";
      if (href.indexOf("data:image/gif") !== 0) continue;
      var host = node.closest ? node.closest(".pp-pic") : null;
      if (!host || host.querySelector('[data-roomcheck-gif="1"]')) continue;
      var img = document.createElement("img");
      img.setAttribute("data-roomcheck-gif", "1");
      img.src = href;
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      img.style.position = "absolute";
      img.style.left = "0";
      img.style.top = "0";
      img.style.width = "100%";
      img.style.height = "100%";
      img.style.display = "block";
      img.style.zIndex = "0";
      img.style.pointerEvents = "none";
      var preserve = node.getAttribute("preserveAspectRatio") || "none";
      img.style.objectFit = preserve === "none" ? "fill" : "contain";
      host.appendChild(img);
    }
  }
  function stateKey(current) {
    var actions = (current.actions || []).map(function (item) {
      if (item && item.kind === "media") {
        var rounded = item.playing ? Math.round((Number(item.currentTime) || 0) * 2) / 2 : item.currentTime;
        return Object.assign({}, item, { currentTime: rounded });
      }
      return item;
    });
    return current.slide + ":" + current.step + ":" + current.steps + ":" + current.running + ":" + JSON.stringify(actions) + ":" + (current.notes || "");
  }
  function send() {
    var current = state();
    if (!current) return;
    window.parent.postMessage(Object.assign({ type: "roomcheck-rich-state" }, current), "*");
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.type !== "roomcheck-rich") return;
    if (!player()) {
      pending.push(data);
      if (pending.length > 20) pending = pending.slice(-20);
      return;
    }
    try {
      apply(data);
      setTimeout(send, 30);
    } catch (error) {
      window.parent.postMessage({ type: "roomcheck-rich-error", message: String(error && error.message || error) }, "*");
    }
  });
  function hideProjectorNotes() {
    if (document.getElementById("roomcheck-hide-notes")) return;
    var style = document.createElement("style");
    style.id = "roomcheck-hide-notes";
    style.textContent = ".pp-notes{display:none!important}.pp-ui button[data-a='notes']{display:none!important}";
    (document.head || document.documentElement).appendChild(style);
  }
  hideProjectorNotes();
  var lastPointerNear = null;
  document.addEventListener("pointermove", function (event) {
    var near = event.clientY >= window.innerHeight - 140;
    if (near === lastPointerNear) return;
    lastPointerNear = near;
    window.parent.postMessage({ type: "roomcheck-rich-pointer", near: near }, "*");
  }, { passive: true });
  var last = "";
  setInterval(function () {
    var current = state();
    if (!current) return;
    var key = stateKey(current);
    if (key === last) return;
    last = key;
    send();
  }, 120);
  function ready() {
    if (!player()) {
      setTimeout(ready, 80);
      return;
    }
    hideProjectorNotes();
    setupAnimatedGifs();
    try {
      while (pending.length && player()) apply(pending.shift());
    } catch (error) {
      window.parent.postMessage({ type: "roomcheck-rich-error", message: String(error && error.message || error) }, "*");
    }
    var current = state();
    if (current) {
      last = stateKey(current);
      send();
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready, { once: true });
  else ready();
})();
</script>`;
}

export function ensureRichBridge(html) {
  const source = String(html || "");
  if (source.includes(RICH_BRIDGE_START)) return source;
  let cleaned = source;
  const start = cleaned.search(/<!-- roomcheck-rich-bridge:v\d+:start -->/);
  if (start >= 0) {
    const rest = cleaned.slice(start);
    const endMatch = rest.match(/<!-- roomcheck-rich-bridge:v\d+:end -->/);
    if (endMatch) cleaned = cleaned.slice(0, start) + rest.slice(endMatch.index + endMatch[0].length);
  }
  // Older injected bridge scripts were appended directly before </body>.
  cleaned = cleaned.replace(
    /\n?<script>\s*\(function \(\) \{\s*var pending = \[\];[\s\S]*?\}\)\(\);\s*<\/script>\s*(?=<\/body>|$)/,
    "",
  );
  const bridge = `${RICH_BRIDGE_START}${richBridgeScript()}${RICH_BRIDGE_END}`;
  if (cleaned.includes("</body>")) return cleaned.replace("</body>", `${bridge}</body>`);
  return cleaned + bridge;
}

export function importRichPresentation(buffer, name) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(409, "Create a presentation first.");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before changing the deck.");
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new HttpError(400, "Choose a PowerPoint presentation.");
  }
  if (buffer.length > PRESENTATION_OFFICE_MAX_BYTES) {
    throw new HttpError(413, "Keep each presentation under 100 MB.");
  }
  const extension = path.extname(path.basename(String(name || "presentation"))).toLowerCase();
  if (!RICH_PRESENTATION_EXTENSIONS.has(extension)) {
    throw new HttpError(415, "Animated slides need a .pptx, .pptm, .ppsx or .potx PowerPoint file.");
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new HttpError(400, "That presentation file is not valid.");
  }
  let converted;
  try {
    converted = convert(buffer, {
      title: cleanString(String(name || "").replace(/\.[^.]+$/, ""), LIMITS.title) || "Presentation",
      lang: "en",
    });
  } catch (error) {
    throw new HttpError(422, "That PowerPoint could not keep its animations and media. The static slide import may still work.");
  }
  const slideCount = Number(converted?.presentation?.slides?.length) || 0;
  if (slideCount === 0) throw new HttpError(422, "That PowerPoint has no slides to import.");
  if (slideCount > PRESENTATION_MAX_SLIDES) {
    throw new HttpError(400, `Keep the presentation to ${PRESENTATION_MAX_SLIDES} slides or fewer.`);
  }
  const html = ensureRichBridge(String(converted.html || ""));
  const htmlBytes = Buffer.byteLength(html, "utf8");
  if (htmlBytes > PRESENTATION_RICH_MAX_HTML_BYTES) {
    throw new HttpError(413, "That PowerPoint is too large for animations and media. Try the static slide import.");
  }
  if (presentation.status === "closed") {
    presentation.status = "ready";
    presentation.closedAt = null;
  }
  removePresentationFiles(presentation.id);
  const dir = presentationDirFor(presentation.id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // A mounted volume may manage permissions.
  }
  const file = richHtmlPath(presentation.id);
  fs.writeFileSync(file, html, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Some filesystems do not support chmod.
  }
  presentation.kind = "rich";
  presentation.rich = { slideCount, version: crypto.randomUUID() };
  resetRichState(presentation);
  presentation.slides = [];
  presentation.currentIndex = 0;
  presentation.scroll = 0;
  presentation.fitMode = "width";
  presentation.activeView = "slides";
  scheduleSave();
  broadcastState();
  return presentation;
}

export function removePresentationFiles(presentationId) {
  if (!presentationId) return;
  try {
    fs.rmSync(presentationDirFor(presentationId), { recursive: true, force: true });
  } catch {
    // Files may already be gone.
  }
}

export function createPresentation(title) {
  if (state.presentation?.status === "live") {
    throw new HttpError(409, "Finish the live presentation before creating another.");
  }
  if (state.presentation) removePresentationFiles(state.presentation.id);
  state.presentation = {
    id: crypto.randomUUID(),
    title: cleanString(title, LIMITS.title) || "Presentation",
    status: "ready",
    kind: "images",
    activeView: "slides",
    fitMode: "width",
    scroll: 0,
    slides: [],
    rich: null,
    richTick: 0,
    richStep: 0,
    richSteps: null,
    richCommand: null,
    richCommands: [],
    richActions: [],
    richNotes: "",
    currentIndex: 0,
    controllerToken: crypto.randomBytes(24).toString("base64url"),
    createdAt: Date.now(),
    startedAt: null,
    closedAt: null,
  };
  scheduleSave();
  broadcastState();
  return state.presentation;
}

export function identifyPresentationSlide(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new HttpError(400, "Choose a slide image.");
  }
  if (buffer.length > PRESENTATION_SLIDE_MAX_BYTES) {
    throw new HttpError(413, "Keep each slide under 25 MB.");
  }
  if (mime === "image/png") {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!buffer.subarray(0, 8).equals(signature)) throw new HttpError(400, "That PNG is not valid.");
    return "png";
  }
  if (mime === "image/jpeg") {
    if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new HttpError(400, "That JPEG is not valid.");
    }
    return "jpg";
  }
  if (mime === "image/webp") {
    if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WEBP") {
      throw new HttpError(400, "That WebP is not valid.");
    }
    return "webp";
  }
  throw new HttpError(415, "Use PNG, JPEG or WebP slide images.");
}

export async function convertOfficePresentation(buffer, name) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new HttpError(400, "Choose a PowerPoint or OpenDocument presentation.");
  }
  if (buffer.length > PRESENTATION_OFFICE_MAX_BYTES) {
    throw new HttpError(413, "Keep each presentation under 100 MB.");
  }
  const originalName = path.basename(String(name || "presentation"));
  const ext = path.extname(originalName).toLowerCase();
  if (!PRESENTATION_OFFICE_EXTENSIONS.has(ext)) {
    throw new HttpError(415, "Use a PowerPoint or OpenDocument presentation (.ppt, .pptx, .ppsx, .odp).");
  }
  const zipBased = [".pptx", ".pptm", ".ppsx", ".potx", ".odp"].includes(ext);
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOle =
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;
  if ((zipBased && !isZip) || (!zipBased && !isOle)) {
    throw new HttpError(400, "That presentation file is not valid.");
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "roomcheck-office-"));
  const profileDir = path.join(tmpDir, "profile");
  const outDir = path.join(tmpDir, "out");
  const inputPath = path.join(tmpDir, `slides${ext}`);
  const binary = process.env.SOFFICE_PATH || "soffice";
  try {
    fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(inputPath, buffer, { mode: 0o600 });
    const args = [
      "--headless",
      "--norestore",
      "--invisible",
      "--nodefault",
      "--nofirststartwizard",
      `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
      "--convert-to",
      "pdf",
      "--outdir",
      outDir,
      inputPath,
    ];
    await new Promise((resolve, reject) => {
      const child = spawn(binary, args, { cwd: tmpDir, stdio: "ignore" });
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
        const timeoutError = new HttpError(504, "The presentation took too long to convert. Try a smaller or simpler file.");
        timeoutError.expose = true;
        finish(timeoutError);
      }, LIBREOFFICE_TIMEOUT_MS);
      child.once("error", (error) => {
        if (error.code === "ENOENT") {
          const missingError = new HttpError(503, "PowerPoint/ODP import needs LibreOffice. Install LibreOffice or use PDF/images.");
          missingError.expose = true;
          finish(missingError);
          return;
        }
        finish(new HttpError(500, "Could not start the presentation converter."));
      });
      child.once("exit", (code) => {
        if (code === 0) finish();
        else finish(new HttpError(422, "That presentation could not be converted. Check that it opens in PowerPoint or LibreOffice."));
      });
    });
    const outputPath = path.join(outDir, "slides.pdf");
    if (!fs.existsSync(outputPath)) {
      throw new HttpError(422, "LibreOffice did not produce a PDF from that presentation.");
    }
    return fs.readFileSync(outputPath);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Temporary files may already be gone.
    }
  }
}

export function addPresentationSlide(buffer, mime, name) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(409, "Create a presentation first.");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before changing the deck.");
  }
  if (presentation.kind === "rich") {
    throw new HttpError(409, "Discard the PowerPoint deck before adding image slides.");
  }
  if (presentation.status === "closed") {
    presentation.status = "ready";
    presentation.closedAt = null;
    presentation.activeView = "slides";
  }
  if (presentation.slides.length >= PRESENTATION_MAX_SLIDES) {
    throw new HttpError(409, `Keep the presentation to ${PRESENTATION_MAX_SLIDES} slides or fewer.`);
  }
  const ext = identifyPresentationSlide(buffer, mime);
  const slide = {
    id: crypto.randomUUID(),
    name: cleanString(name, 80) || `Slide ${presentation.slides.length + 1}`,
    type: mime,
    ext,
    rotation: 0,
  };
  const dir = presentationDirFor(presentation.id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // A mounted volume may manage permissions.
  }
  const file = presentationSlidePath(presentation.id, slide.id, ext);
  fs.writeFileSync(file, buffer, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Some filesystems do not support chmod.
  }
  presentation.slides.push(slide);
  scheduleSave();
  broadcastState();
  return presentation;
}

export function deletePresentationSlide(slideId) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before changing the deck.");
  }
  if (presentation.kind === "rich") {
    throw new HttpError(409, "Discard the PowerPoint deck before changing image slides.");
  }
  if (presentation.status === "closed") {
    presentation.status = "ready";
    presentation.closedAt = null;
    presentation.activeView = "slides";
  }
  const index = presentation.slides.findIndex((slide) => slide.id === slideId);
  if (index === -1) throw new HttpError(404, "Slide not found.");
  const [slide] = presentation.slides.splice(index, 1);
  try {
    fs.unlinkSync(presentationSlidePath(presentation.id, slide.id, slide.ext));
  } catch {
    // Already gone.
  }
  presentation.currentIndex = Math.min(
    presentation.currentIndex,
    Math.max(0, presentation.slides.length - 1),
  );
  scheduleSave();
  broadcastState();
  return presentation;
}

export function startPresentation() {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(409, "Create a presentation first.");
  if (presentation.status === "live") {
    if (state.sessionClosedAt) {
      state.sessionClosedAt = null;
      scheduleSave();
      broadcastState();
    }
    return presentation;
  }
  if (state.round?.status === "open") {
    throw new HttpError(409, "End the current interaction before starting the deck.", "round_active");
  }
  if (state.survey?.status === "open") {
    throw new HttpError(409, "End the current survey before starting the deck.", "survey_active");
  }
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  presentation.status = "live";
  presentation.activeView = "slides";
  presentation.currentIndex = 0;
  presentation.scroll = 0;
  if (presentation.kind === "rich") {
    presentation.richStep = 0;
    presentation.richSteps = null;
    presentation.richCommands = [];
    presentation.richActions = [];
    presentation.richNotes = "";
    queueRichCommand(presentation, { action: "goto", index: 0, instant: true });
  }
  presentation.startedAt = Date.now();
  presentation.closedAt = null;
  state.sessionClosedAt = null;
  scheduleSave();
  broadcastState();
  return presentation;
}

export function controlPresentation(action, index, fitMode, scroll, itemId, mediaAction, mediaValue) {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  if (presentation.status !== "live") throw new HttpError(409, "The presentation is not live.", "presentation_not_live");
  if (action === "close") {
    presentation.status = "closed";
    presentation.closedAt = Date.now();
    clearInteractionTimers();
    state.round = null;
    state.survey = null;
    state.session = null;
    state.sessionClosedAt = Date.now();
    presentation.activeView = "slides";
  } else if (action === "slides") {
    clearInteractionTimers();
    state.round = null;
    state.survey = null;
    state.session = null;
    state.sessionClosedAt = null;
    presentation.activeView = "slides";
  } else if (presentation.kind === "rich") {
    if (action === "fit") {
      if (fitMode !== "width" && fitMode !== "page") {
        throw new HttpError(400, "Choose fit width or fit page.");
      }
      presentation.fitMode = fitMode;
    } else if (action === "scroll" || action === "rotate") {
      return presentation;
    } else if (action === "activate") {
      const id = cleanString(itemId, 80);
      if (!id) throw new HttpError(400, "Choose a slide action.");
      const available =
        Array.isArray(presentation.richActions) &&
        presentation.richActions.find((item) => item.id === id);
      if (!available) {
        throw new HttpError(409, "That slide action is no longer available.", "rich_action_unavailable");
      }
      const command = { action: "activate", itemId: id };
      if (mediaAction !== undefined && mediaAction !== null && mediaAction !== "") {
        if (available.kind !== "media") {
          throw new HttpError(400, "That slide action is not a media control.");
        }
        const operation = String(mediaAction);
        if (!["toggle", "seek", "mute", "volume"].includes(operation)) {
          throw new HttpError(400, "Unknown media control.");
        }
        command.mediaAction = operation;
        if (operation === "seek") {
          const seconds = Number(mediaValue);
          if (!Number.isFinite(seconds) || seconds < 0) throw new HttpError(400, "Choose a valid seek time.");
          command.value = Math.min(86400, Math.round(seconds * 10) / 10);
        } else if (operation === "volume") {
          const level = Number(mediaValue);
          if (!Number.isFinite(level) || level < 0 || level > 1) {
            throw new HttpError(400, "Choose a volume between 0 and 1.");
          }
          command.value = Math.round(level * 100) / 100;
        } else if (operation === "mute") {
          command.value = Boolean(mediaValue);
        }
      }
      queueRichCommand(presentation, command);
    } else if (action === "next" || action === "prev") {
      queueRichCommand(presentation, { action });
    } else if (action === "goto") {
      const next = Number(index);
      if (!Number.isInteger(next) || next < 0 || next >= presentation.rich.slideCount) {
        throw new HttpError(400, "That slide does not exist.");
      }
      const changedSlide = presentation.currentIndex !== next;
      presentation.currentIndex = next;
      presentation.richStep = 0;
      presentation.richSteps = null;
      if (changedSlide) {
        presentation.richActions = [];
        presentation.richNotes = "";
      }
      queueRichCommand(presentation, { action: "goto", index: next, instant: true });
    } else {
      throw new HttpError(400, "Unknown presentation action.");
    }
  } else if (action === "fit") {
    if (fitMode !== "width" && fitMode !== "page") {
      throw new HttpError(400, "Choose fit width or fit page.");
    }
    presentation.fitMode = fitMode;
    if (fitMode === "page") presentation.scroll = 0;
  } else if (action === "scroll") {
    const value = Number(scroll);
    if (!Number.isFinite(value)) throw new HttpError(400, "Choose a valid scroll position.");
    if (Number.isInteger(Number(index)) && Number(index) !== presentation.currentIndex) {
      return presentation;
    }
    presentation.scroll = Math.min(1, Math.max(0, value));
  } else if (action === "rotate") {
    const slide = presentation.slides[presentation.currentIndex];
    if (!slide) throw new HttpError(409, "There is no current slide to rotate.");
    slide.rotation = ((Number(slide.rotation) || 0) + 90) % 360;
    presentation.scroll = 0;
  } else if (action === "next") {
    const last = Math.max(0, presentation.slides.length - 1);
    presentation.currentIndex = Math.min(
      last,
      Math.max(0, (Number(presentation.currentIndex) || 0) + 1),
    );
    presentation.scroll = 0;
  } else if (action === "prev") {
    presentation.currentIndex = Math.max(
      0,
      (Number(presentation.currentIndex) || 0) - 1,
    );
    presentation.scroll = 0;
  } else if (action === "goto") {
    const next = Number(index);
    if (!Number.isInteger(next) || next < 0 || next >= presentation.slides.length) {
      throw new HttpError(400, "That slide does not exist.");
    }
    presentation.currentIndex = next;
    presentation.scroll = 0;
  } else {
    throw new HttpError(400, "Unknown presentation action.");
  }
  scheduleSave();
  broadcastState();
  return presentation;
}

export function syncRichPresentation(index, step, steps, actions, notes) {
  const presentation = state.presentation;
  if (!presentation || presentation.kind !== "rich") {
    throw new HttpError(404, "There is no PowerPoint presentation to sync.", "rich_missing");
  }
  const count = presentation.rich?.slideCount || 0;
  const nextIndex = Math.floor(Number(index));
  if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex >= count) {
    throw new HttpError(400, "That slide does not exist.");
  }
  const nextStep = Math.max(0, Math.floor(Number(step) || 0));
  const stepsNumber = Number(steps);
  const nextSteps = Number.isFinite(stepsNumber) && stepsNumber >= 0 ? Math.floor(stepsNumber) : null;
  let changed = false;
  if (presentation.currentIndex !== nextIndex) {
    presentation.currentIndex = nextIndex;
    presentation.scroll = 0;
    changed = true;
  }
  if ((Number(presentation.richStep) || 0) !== nextStep) {
    presentation.richStep = nextStep;
    changed = true;
  }
  if (presentation.richSteps !== nextSteps) {
    presentation.richSteps = nextSteps;
    changed = true;
  }
  if (Array.isArray(actions)) {
    const nextActions = sanitizeRichActions(actions, count);
    if (JSON.stringify(nextActions) !== JSON.stringify(presentation.richActions || [])) {
      presentation.richActions = nextActions;
      changed = true;
    }
  }
  if (typeof notes === "string") {
    const nextNotes = sanitizeRichNotes(notes);
    if ((presentation.richNotes || "") !== nextNotes) {
      presentation.richNotes = nextNotes;
      changed = true;
    }
  }
  if (changed) {
    scheduleSave();
    broadcastState();
  }
  return presentation;
}

export function prunePresentationFiles() {
  if (!fs.existsSync(PRESENTATION_DIR)) return;
  const cutoff = Date.now() - PRESENTATION_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const activeId = state.presentation?.id || null;
  for (const entry of fs.readdirSync(PRESENTATION_DIR)) {
    if (entry === activeId) continue;
    const target = path.join(PRESENTATION_DIR, entry);
    try {
      if (fs.statSync(target).mtimeMs < cutoff) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    } catch {
      // A damaged or already-removed directory is fine to skip.
    }
  }
}

export function discardPresentationDeck() {
  const presentation = state.presentation;
  if (!presentation) throw new HttpError(404, "Presentation not found.", "presentation_missing");
  if (presentation.status === "live") {
    throw new HttpError(409, "End the presentation before discarding the deck.");
  }
  removePresentationFiles(presentation.id);
  presentation.slides = [];
  presentation.kind = "images";
  presentation.rich = null;
  resetRichState(presentation);
  presentation.currentIndex = 0;
  presentation.scroll = 0;
  presentation.status = "ready";
  presentation.activeView = "slides";
  presentation.startedAt = null;
  presentation.closedAt = null;
  clearInteractionTimers();
  state.round = null;
  state.survey = null;
  state.session = null;
  state.sessionClosedAt = null;
  scheduleSave();
  broadcastState();
  return presentation;
}
