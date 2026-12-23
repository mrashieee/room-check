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
import {
  LIBREOFFICE_TIMEOUT_MS,
  LIMITS,
  PRESENTATION_DIR,
  PRESENTATION_MAX_SLIDES,
  PRESENTATION_OFFICE_EXTENSIONS,
  PRESENTATION_OFFICE_MAX_BYTES,
  PRESENTATION_RETENTION_DAYS,
  PRESENTATION_SLIDE_MAX_BYTES,
} from "./config.mjs";
import { cleanString, presentationSlidePath } from "./domain.mjs";
import { HttpError } from "./errors.mjs";
import { scheduleSave } from "./persistence.mjs";
import { broadcastState } from "./events.mjs";
import { clearInteractionTimers } from "./interactions.mjs";
import { state } from "./runtime.mjs";

export function presentationDirFor(presentationId) {
  return path.join(PRESENTATION_DIR, presentationId);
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
    activeView: "slides",
    fitMode: "width",
    scroll: 0,
    slides: [],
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
  presentation.startedAt = Date.now();
  presentation.closedAt = null;
  state.sessionClosedAt = null;
  scheduleSave();
  broadcastState();
  return presentation;
}

export function controlPresentation(action, index, fitMode, scroll) {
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
