/*
 * Room Check — isolated development server
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const child = spawn(
  process.execPath,
  ["--watch", "--env-file-if-exists=.env", "server.mjs"],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      DATA_DIR: path.join(os.tmpdir(), "room-check-dev"),
      PORT: "3100",
    },
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}

child.on("exit", (code) => process.exit(code ?? 0));
