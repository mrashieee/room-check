/*
 * Room Check — cross-platform syntax check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const skip = new Set(["node_modules", ".git", ".data", ".local", "test-results"]);
const files = [];

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(target);
    } else if (/\.(mjs|js)$/.test(entry.name)) {
      files.push(target);
    }
  }
}

walk(root);
files.sort();

let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.status !== 0) failed += 1;
}

if (failed) {
  console.error(`\ncheck: ${failed} file(s) failed.`);
  process.exit(1);
}
console.log(`check: ${files.length} JavaScript file(s) OK.`);
