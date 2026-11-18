/*
 * Room Check — HTTP errors
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

export class HttpError extends Error {
  constructor(status, message, code = "") {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}
