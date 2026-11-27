/*
 * Room Check — tie-breaker wheel
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { api, formatList } from "../common.js";
import { contrastRatio } from "../theme-config.js";

const WHEEL_ANIMATION_MS = 6500;
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

export function createWheel({
  elements,
  applyState,
  applyChoiceInk,
}) {
  const {
    overlay,
    panel,
    disc,
    legend,
    title,
    subtitle,
    status,
    spinButton,
    result,
  } = elements;

  let wheelRoundId = null;
  let wheelOptions = [];
  let wheelAutoTimer = null;
  let wheelFallbackTimer = null;
  let wheelStopTimer = null;
  let wheelSpinBusy = false;
  let wheelWinnerId = null;
  let wheelIsOpen = false;
  let wheelInerted = [];
  let wheelReturnFocus = null;

  function clearWheelTimers() {
    clearTimeout(wheelAutoTimer);
    wheelAutoTimer = null;
    clearTimeout(wheelFallbackTimer);
    wheelFallbackTimer = null;
    clearTimeout(wheelStopTimer);
    wheelStopTimer = null;
  }

  function buildWheelSvg(tiedOptions) {
    const ns = "http://www.w3.org/2000/svg";
    const size = 200;
    const center = size / 2;
    const radius = 96;
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Tie-breaker wheel with " + tiedOptions.map((option) => option.label).join(", "));

    const slice = (Math.PI * 2) / tiedOptions.length;
    const styles = getComputedStyle(document.documentElement);

    tiedOptions.forEach((option, index) => {
      const start = -Math.PI / 2 + index * slice;
      const end = start + slice;
      const x1 = center + radius * Math.cos(start);
      const y1 = center + radius * Math.sin(start);
      const x2 = center + radius * Math.cos(end);
      const y2 = center + radius * Math.sin(end);
      const largeArc = slice > Math.PI ? 1 : 0;

      const path = document.createElementNS(ns, "path");
      path.setAttribute(
        "d",
        `M ${center} ${center} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`,
      );
      const color =
        styles.getPropertyValue(`--data-${option.color}`).trim() ||
        styles.getPropertyValue(`--${option.color}`).trim() ||
        "#e6b422";
      const ink = styles.getPropertyValue("--color-ink").trim() || "#1d3b32";
      const paper = styles.getPropertyValue("--color-paper").trim() || "#f6ecd7";
      const textInk = contrastRatio(color, ink) >= contrastRatio(color, paper) ? ink : paper;
      path.setAttribute("fill", color);
      path.setAttribute("stroke", ink);
      path.setAttribute("stroke-width", "1.2");
      svg.append(path);

      const mid = start + slice / 2;
      const text = document.createElementNS(ns, "text");
      text.setAttribute("x", (center + Math.cos(mid) * radius * 0.64).toFixed(2));
      text.setAttribute("y", (center + Math.sin(mid) * radius * 0.64).toFixed(2));
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("dominant-baseline", "central");
      text.setAttribute("fill", textInk);
      text.setAttribute("font-family", "Golos Text, sans-serif");
      text.setAttribute("font-size", "13");
      text.setAttribute("font-weight", "600");
      text.textContent = LETTERS[index] || String(index + 1);
      svg.append(text);
    });

    return svg;
  }

  function renderWheelLegend(tiedOptions) {
    legend.replaceChildren();
    tiedOptions.forEach((option, index) => {
      const item = document.createElement("div");
      item.className = "wheel-legend-item";
      item.dataset.color = option.color || "lime";
      item.dataset.optionId = option.optionId;
      applyChoiceInk(item, item.dataset.color);

      const letter = document.createElement("span");
      letter.className = "wheel-legend-letter";
      letter.textContent = LETTERS[index] || String(index + 1);

      const label = document.createElement("span");
      label.className = "wheel-legend-label";
      label.textContent = option.label;

      item.append(letter, label);
      legend.append(item);
    });
  }

  function revealWheelWinner(winnerId) {
    const winner = wheelOptions.find((option) => option.optionId === winnerId);
    if (!winner) return;
    result.textContent = `${winner.label} wins!`;
    result.hidden = false;
    status.textContent = "The wheel has chosen.";
    legend.querySelectorAll(".wheel-legend-item").forEach((item) => {
      item.classList.toggle("is-winner", item.dataset.optionId === winnerId);
    });
  }

  function setWheelBackgroundInert(inert) {
    if (inert) {
      if (wheelInerted.length) return;
      for (const child of document.body.children) {
        if (child === overlay || child.inert) continue;
        child.inert = true;
        wheelInerted.push(child);
      }
      return;
    }
    for (const child of wheelInerted) child.inert = false;
    wheelInerted = [];
  }

  function hideWheel() {
    const returnFocus = wheelReturnFocus;
    const focusWasInside = overlay.contains(document.activeElement);
    wheelReturnFocus = null;
    clearWheelTimers();
    setWheelBackgroundInert(false);
    overlay.hidden = true;
    wheelIsOpen = false;
    wheelRoundId = null;
    wheelWinnerId = null;
    wheelSpinBusy = false;
    wheelOptions = [];
    spinButton.hidden = true;
    result.hidden = true;
    result.textContent = "";
    legend.replaceChildren();
    disc.classList.remove("is-waiting");
    disc.replaceChildren();
    disc.style.transition = "none";
    disc.style.transform = "rotate(0deg)";
    if (focusWasInside && returnFocus && returnFocus.isConnected) returnFocus.focus();
  }

  function showWheel(round) {
    if (!round.tieBreak || round.tieBreak.status === "done") {
      hideWheel();
      return;
    }

    const tiedOptions = round.results.winners
      .map((optionId) => round.results.options.find((option) => option.optionId === optionId))
      .filter(Boolean);
    if (tiedOptions.length < 2) {
      hideWheel();
      return;
    }

    if (wheelRoundId !== round.id || !wheelIsOpen) {
      clearWheelTimers();
      wheelRoundId = round.id;
      wheelIsOpen = true;
      wheelWinnerId = null;
      wheelSpinBusy = false;
      wheelOptions = tiedOptions;
      title.textContent = "The room is split.";
      subtitle.textContent = `One spin decides between ${formatList(tiedOptions.map((option) => option.label))}.`;
      spinButton.hidden = true;
      result.hidden = true;
      result.textContent = "";
      legend.replaceChildren();
      renderWheelLegend(tiedOptions);
      disc.replaceChildren(buildWheelSvg(tiedOptions));
      disc.classList.remove("is-waiting");
      disc.style.transition = "none";
      disc.style.transform = "rotate(0deg)";
      overlay.hidden = false;
      wheelReturnFocus = document.activeElement;
      setWheelBackgroundInert(true);
      panel?.focus();
      if (round.tieBreak.status === "ready") {
        status.textContent = "Starting the wheel…";
        wheelAutoTimer = setTimeout(() => {
          wheelAutoTimer = null;
          spinWheel();
        }, 900);
      } else {
        status.textContent = "Spinning…";
        disc.classList.add("is-waiting");
      }
    } else if (round.tieBreak.status === "spinning" && !wheelWinnerId) {
      clearTimeout(wheelAutoTimer);
      wheelAutoTimer = null;
      status.textContent = "Spinning…";
      disc.classList.add("is-waiting");
    }
  }

  async function spinWheel() {
    if (!wheelIsOpen || wheelSpinBusy || wheelWinnerId) return;
    const spinningRoundId = wheelRoundId;
    clearTimeout(wheelAutoTimer);
    wheelAutoTimer = null;
    wheelSpinBusy = true;
    spinButton.hidden = true;
    disc.classList.remove("is-waiting");
    status.textContent = "Spinning…";

    try {
      const response = await api("/api/host/tiebreak/spin", { method: "POST", body: {} });
      if (!wheelIsOpen || wheelRoundId !== spinningRoundId) return;
      wheelWinnerId = response.winnerOptionId;
      disc.classList.remove("is-waiting");
      const index = wheelOptions.findIndex((option) => option.optionId === wheelWinnerId);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        revealWheelWinner(wheelWinnerId);
        wheelSpinBusy = false;
        return;
      }
      const slice = 360 / wheelOptions.length;
      const offset = 360 - ((index + 0.5) * slice) % 360;
      const rotation = 360 * 6 + offset;

      disc.style.transition = "none";
      disc.style.transform = "rotate(0deg)";
      void disc.offsetWidth;
      disc.style.transition = `transform ${WHEEL_ANIMATION_MS}ms cubic-bezier(0.08, 0.82, 0.12, 1)`;
      requestAnimationFrame(() => {
        disc.style.transform = `rotate(${rotation}deg)`;
      });

      clearTimeout(wheelStopTimer);
      wheelStopTimer = setTimeout(() => {
        wheelStopTimer = null;
        revealWheelWinner(wheelWinnerId);
      }, WHEEL_ANIMATION_MS + 120);

      wheelFallbackTimer = setTimeout(async () => {
        wheelFallbackTimer = null;
        try {
          const payload = await api("/api/host/state");
          if (payload?.state) applyState(payload.state, payload.rev);
        } catch {
          // The WebSocket state will catch up if this fails.
        }
      }, WHEEL_ANIMATION_MS + 3200);
    } catch (error) {
      if (!wheelIsOpen) return;
      wheelSpinBusy = false;
      disc.classList.remove("is-waiting");
      status.textContent = error?.message || "Could not spin the wheel.";
      spinButton.hidden = false;
      spinButton.textContent = "Try again";
    }
  }

  return {
    show: showWheel,
    hide: hideWheel,
    spin: spinWheel,
    isOpen: () => wheelIsOpen,
    isBusy: () => wheelSpinBusy,
  };
}
