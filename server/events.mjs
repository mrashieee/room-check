/*
 * Room Check — state revision and broadcast scheduler
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * Domain modules announce state changes here; the HTTP/WebSocket layer
 * installs the actual sender. This keeps services independent of ws.
 */

let stateRev = Date.now();
let broadcastTimer = null;
let sender = null;

export function getStateRev() {
  return stateRev;
}

export function setBroadcastSender(next) {
  sender = typeof next === "function" ? next : null;
}

export function broadcastState() {
  stateRev += 1;
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    if (sender) sender();
  }, 30);
}

export function stopBroadcast() {
  if (broadcastTimer) clearTimeout(broadcastTimer);
  broadcastTimer = null;
}
