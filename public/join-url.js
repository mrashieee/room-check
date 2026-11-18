/*
 * Room Check — audience join URL selection
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * Pure helper so the LAN/custom-domain fallback can be tested without a
 * browser. The server's detected LAN address is not always the address the
 * host used to open the console; in that case the current origin is the safer
 * base, but the audience path must stay `/join`.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function chooseInitialJoinUrl({ hostname, origin, config } = {}) {
  const source = config && typeof config === "object" ? config : {};
  let originJoin = "";
  try {
    originJoin = new URL("/join", origin).href;
  } catch {
    originJoin = "";
  }

  if (source.publicUrl && source.joinUrl) return source.joinUrl;
  if (hostname && !LOCAL_HOSTS.has(hostname)) return originJoin || source.joinUrl || "";
  return source.joinUrl || originJoin;
}
