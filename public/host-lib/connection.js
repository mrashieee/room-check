/*
 * Room Check — host WebSocket and fallback polling
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { ApiError, LiveConnection, api, renderConnection } from "../common.js";

export function createHostConnection({ elements, applyState, handleAuthFailure }) {
  const { connectionPill, connectionLabel } = elements;
  let connection = null;
  let pollTimer = null;
  let pollBusy = false;

  async function poll() {
    if (pollBusy) return;
    pollBusy = true;
    try {
      const payload = await api("/api/host/state");
      if (payload?.state) applyState(payload.state, payload.rev);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        handleAuthFailure();
      }
    } finally {
      pollBusy = false;
    }
  }

  function startPolling() {
    if (pollTimer) return;
    poll();
    pollTimer = setInterval(poll, 3000);
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function connect() {
    if (connection) connection.close();
    connection = new LiveConnection({
      role: "host",
      onState: (state, you, rev) => applyState(state, rev),
      onStatus(status) {
        renderConnection(
          connectionPill,
          connectionLabel,
          status,
          status === "online" ? "Connected" : status === "offline" ? "Reconnecting" : "Connecting",
        );
        if (status === "online") {
          stopPolling();
        } else {
          startPolling();
        }
      },
    });
  }

  function close() {
    if (connection) connection.close();
    connection = null;
    stopPolling();
  }

  return {
    connect,
    close,
    startPolling,
    stopPolling,
    get: () => connection,
  };
}
