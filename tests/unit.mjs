/*
 * Room Check unit tests (no browser required)
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 *
 * Fast HTTP-level tests against a temporary server instance:
 * backup rotation, tie-break secrecy, vote rate limiting, token
 * invalidation on close, strict input validation and logo caching.
 */

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeInteraction, roomPhase } from "../state-machines.mjs";
import { chooseInitialJoinUrl } from "../public/join-url.js";
import { DEFAULT_THEME, contrastRatio, themeCssVariables } from "../public/theme-config.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const password = "unit-test-password-123";

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startServer(port, dataDir, env = {}, { allowExisting = false } = {}) {
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      UPDATE_CHECK: "off",
      PUBLIC_URL: "",
      ...env,
      DATA_DIR: dataDir,
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let setupCode = "";
  const base = `http://127.0.0.1:${port}`;
  const append = (chunk) => {
    output += chunk.toString();
    const match = output.match(/FIRST-RUN SETUP CODE:\s*([A-Z0-9-]+)/);
    if (match) setupCode = match[1];
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (setupCode || allowExisting) {
      try {
        const response = await fetch(base + "/healthz");
        if (response.ok) return { child, base, setupCode };
      } catch {
        // Server is still starting.
      }
    }
    if (child.exitCode !== null) throw new Error(`Server exited early.\n${output}`);
    await wait(150);
  }
  throw new Error(`Server did not start.\n${output}`);
}

async function stopServer(server) {
  if (!server?.child || server.child.exitCode !== null) return;
  server.child.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    server.child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function hostFetch(base, cookie, url, options = {}) {
  return fetch(base + url, {
    credentials: "omit",
    ...options,
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(options.headers || {}) },
  });
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "room-check-unit-"));
const port = await findFreePort();
const server = await startServer(port, dataDir);
const { base, setupCode } = server;
let cookie = "";

try {
  await test("pure room projections cover closed and ended states", () => {
    assert.equal(roomPhase({ survey: null, round: null, sessionClosedAt: null }), "idle");
    assert.equal(roomPhase({ survey: { status: "closed" }, round: null, sessionClosedAt: 1 }), "survey_closed");
    assert.deepEqual(
      describeInteraction({ survey: { status: "closed" }, round: null }),
      { kind: "survey", phase: "closed", active: false },
    );
    assert.equal(roomPhase({ survey: null, round: null, sessionClosedAt: 1 }), "ended");
  });

  await test("accent ink follows the contrast of the primary colour", () => {
    const darkAccent = themeCssVariables(DEFAULT_THEME);
    assert.equal(darkAccent["--color-accent-ink"], DEFAULT_THEME.colors.paper);
    assert.ok(
      contrastRatio(darkAccent["--color-accent-ink"], darkAccent["--color-accent"]) >= 4.5,
      "dark primary should use paper ink at 4.5:1 or better",
    );

    const lightAccent = themeCssVariables({
      ...DEFAULT_THEME,
      palette: "custom",
      colors: { ...DEFAULT_THEME.colors, primary: "#f4b942" },
    });
    assert.equal(lightAccent["--color-accent-ink"], DEFAULT_THEME.colors.ink);
    assert.ok(
      contrastRatio(lightAccent["--color-accent-ink"], lightAccent["--color-accent"]) >= 4.5,
      "light primary should use ink at 4.5:1 or better",
    );
  });

  await test("LAN and custom-host join URLs keep the /join path", () => {
    const lanConfig = {
      joinUrl: "http://192.168.1.20:3000/join",
      publicUrl: false,
    };
    assert.equal(
      chooseInitialJoinUrl({
        hostname: "192.168.1.20",
        origin: "http://192.168.1.20:3000",
        config: lanConfig,
      }),
      "http://192.168.1.20:3000/join",
    );
    assert.equal(
      chooseInitialJoinUrl({
        hostname: "poll.example.test",
        origin: "https://poll.example.test",
        config: lanConfig,
      }),
      "https://poll.example.test/join",
    );
    assert.equal(
      chooseInitialJoinUrl({
        hostname: "localhost",
        origin: "http://localhost:3000",
        config: lanConfig,
      }),
      "http://192.168.1.20:3000/join",
    );
    assert.equal(
      chooseInitialJoinUrl({
        hostname: "poll.example.test",
        origin: "https://poll.example.test",
        config: { joinUrl: "https://poll.example.test/join", publicUrl: true },
      }),
      "https://poll.example.test/join",
    );
  });

  await test("backup rotation keeps newest N", () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "room-check-backup-"));
    const dir = path.join(parent, "data");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "state.json"), "{}");
    for (let i = 1; i <= 4; i += 1) {
      fs.mkdirSync(path.join(parent, `.data-backup-0-seed-${i}`));
    }
    execFileSync(process.execPath, ["scripts/backup-data.mjs"], {
      cwd: root,
      env: { ...process.env, DATA_DIR: dir, BACKUP_KEEP: "3" },
      stdio: "pipe",
    });
    const backups = fs
      .readdirSync(parent)
      .filter((name) => name.startsWith(".data-backup-"));
    assert.ok(backups.length <= 3, `expected <=3 backups, got ${backups.length}`);
    const timestamped = backups.filter((name) => /^\.data-backup-\d/.test(name));
    assert.ok(timestamped.length >= 1, "expected at least one timestamped backup");
    const newest = timestamped.sort().pop();
    const mode = fs.statSync(path.join(parent, newest)).mode & 0o777;
    assert.equal(mode, 0o700, `backup dir mode ${mode.toString(8)}, expected 700`);
    fs.rmSync(parent, { recursive: true, force: true });
  });

  await test("host setup and login work", async () => {
    let response = await fetch(base + "/api/host/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setupCode, password }),
    });
    assert.equal(response.status, 201, `setup failed: ${await response.text()}`);
    const setCookie = response.headers.get("set-cookie") || "";
    assert.match(setCookie, /roomcheck_host=/);
    cookie = setCookie.split(";")[0];

    response = await hostFetch(base, cookie, "/api/host/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    if (response.status !== 200) assert.fail(`login failed: ${await response.text()}`);
    const refreshed = (response.headers.get("set-cookie") || "").split(";")[0];
    if (refreshed) cookie = refreshed;

    response = await hostFetch(base, "roomcheck_host=stale", "/api/host/state");
    assert.equal(response.status, 401, "stale cookie should be rejected");
  });

  await test("health exposes the derived room phase", async () => {
    const response = await fetch(base + "/healthz");
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.equal(health.ok, true);
    assert.equal(typeof health.phase, "string");
    assert.equal(typeof health.presentation, "string");
    assert.ok(Number.isInteger(health.rev) && health.rev > 0);
  });

  await test("the how-to guide is public and linked from every page", async () => {
    const response = await fetch(base + "/how-to");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /text\/html/);
    const guide = await response.text();
    assert.match(guide, /How to use/i);
    assert.match(guide, /src="\/help\/poll-stage.png"/);

    const publicDir = path.join(root, "public");
    const pages = fs.readdirSync(publicDir).filter((file) => file.endsWith(".html"));
    for (const page of pages) {
      const source = fs.readFileSync(path.join(publicDir, page), "utf8");
      assert.match(source, /href="\/how-to"/, `${page} should link to the guide`);
    }
  });

  await test("QR endpoint accepts room links and rejects arbitrary public URLs", async () => {
    const config = await (await fetch(base + "/api/config")).json();
    let response = await fetch(base + "/api/qr?data=" + encodeURIComponent(config.joinUrl));
    assert.equal(response.status, 200);
    response = await fetch(base + "/api/qr?data=" + encodeURIComponent("https://evil.example/phish"));
    assert.equal(response.status, 403);
    response = await hostFetch(
      base,
      cookie,
      "/api/qr?data=" + encodeURIComponent("https://custom.example/join"),
    );
    assert.equal(response.status, 200);
  });

  await test("strict duration validation rejects garbage", async () => {
    const response = await hostFetch(base, cookie, "/api/host/open", {
      method: "POST",
      body: JSON.stringify({ mode: "poll", question: "Q?", options: ["A", "B"], durationSec: "60abc" }),
    });
    assert.equal(response.status, 400, `expected 400, got ${response.status}`);
  });

  await test("tie-break winner hidden until done", async () => {
    let response = await hostFetch(base, cookie, "/api/host/open", {
      method: "POST",
      body: JSON.stringify({
        mode: "poll",
        question: "Tied?",
        options: ["A", "B"],
        durationSec: 0,
        spinOnTie: true,
      }),
    });
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    const { roundId } = await response.json();
    for (const [player, option] of [["player-a-12345678", "o1"], ["player-b-12345678", "o2"]]) {
      response = await fetch(base + "/api/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: player, optionId: option }),
      });
      if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    }
    response = await hostFetch(base, cookie, "/api/host/reveal", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/host/tiebreak/spin", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    const spin = await response.json();
    assert.ok(spin.endsAt, "spin response should include endsAt");

    response = await fetch(base + "/api/state");
    const publicState = (await response.json()).state;
    assert.equal(publicState.round.tieBreak.status, "spinning");
    assert.equal(publicState.round.tieBreak.winnerOptionId, null, "public state must hide the winner while spinning");
  });

  await test("vote rate limit trips after a burst", async () => {
    let response = await hostFetch(base, cookie, "/api/host/open", {
      method: "POST",
      body: JSON.stringify({ mode: "poll", question: "Burst?", options: ["A", "B"], durationSec: 0 }),
    });
    if (response.status !== 200) assert.fail(`open failed: ${await response.text()}`);
    let limited = false;
    for (let i = 0; i < 80; i += 1) {
      response = await fetch(base + "/api/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: "rate-limit-probe-123456", optionId: "o1" }),
      });
      if (response.status === 429) {
        limited = true;
        break;
      }
      if (response.status !== 200) assert.fail(`unexpected vote status ${response.status}: ${await response.text()}`);
    }
    assert.ok(limited, "expected a 429 after a burst of votes");
  });

  await test("logo responses are not immutably cached", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    let response = await hostFetch(base, cookie, "/api/host/theme/logo", {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: png,
    });
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    response = await fetch(base + "/api/theme/logo");
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    assert.match(response.headers.get("cache-control") || "", /no-store/);
  });

  await test("closed presentation invalidates the controller token", async () => {
    let response = await hostFetch(base, cookie, "/api/host/reset", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`reset failed: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/host/presentation/create", {
      method: "POST",
      body: JSON.stringify({ title: "Unit deck" }),
    });
    if (response.status !== 201) assert.fail(`create failed: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/host/presentation/state");
    const before = await response.json();
    const token = before.token;
    assert.ok(token, "expected a controller token");
    response = await hostFetch(base, cookie, "/api/host/presentation/start", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/host/presentation/close", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`expected 200, got ${response.status}: ${await response.text()}`);
    response = await fetch(base + `/api/controller/state?token=${encodeURIComponent(token)}`);
    assert.equal(response.status, 401, "closed presentation token should be rejected");
  });

  await test("reopening keeps slides and the controller token", async () => {
    let response = await hostFetch(base, cookie, "/api/host/presentation/reopen", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`reopen failed: ${await response.text()}`);
    const reopened = await response.json();
    assert.equal(reopened.presentation.status, "ready");
    assert.ok(reopened.token && reopened.token.length >= 24, "expected the token to survive reopen");

    response = await fetch(base + `/api/controller/state?token=${encodeURIComponent(reopened.token)}`);
    if (response.status !== 200) assert.fail(`controller state failed: ${await response.text()}`);
  });

  await test("presentation title updates on the controller while ready and live", async () => {
    let response = await hostFetch(base, cookie, "/api/host/presentation/state");
    const before = await response.json();
    const token = before.token;
    response = await hostFetch(base, cookie, `/api/controller/state?token=${encodeURIComponent(token)}`);
    const readyBefore = await response.json();

    response = await hostFetch(base, cookie, "/api/host/presentation/title", {
      method: "POST",
      body: JSON.stringify({ title: "Renamed ready deck" }),
    });
    if (response.status !== 200) assert.fail(`ready title update failed: ${response.status}: ${await response.text()}`);
    assert.equal((await response.json()).presentation.title, "Renamed ready deck");
    response = await hostFetch(base, cookie, `/api/controller/state?token=${encodeURIComponent(token)}`);
    const readyAfter = await response.json();
    assert.equal(readyAfter.state.presentation.title, "Renamed ready deck");
    assert.ok(readyAfter.rev > readyBefore.rev, "expected title update to advance state revision");

    response = await hostFetch(base, cookie, "/api/host/presentation/start", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`start failed: ${response.status}: ${await response.text()}`);
    response = await hostFetch(base, cookie, `/api/controller/state?token=${encodeURIComponent(token)}`);
    const liveBefore = await response.json();
    response = await hostFetch(base, cookie, "/api/host/presentation/title", {
      method: "POST",
      body: JSON.stringify({ title: "Renamed live deck" }),
    });
    if (response.status !== 200) assert.fail(`live title update failed: ${response.status}: ${await response.text()}`);
    assert.equal((await response.json()).presentation.title, "Renamed live deck");
    response = await hostFetch(base, cookie, `/api/controller/state?token=${encodeURIComponent(token)}`);
    const liveAfter = await response.json();
    assert.equal(liveAfter.state.presentation.title, "Renamed live deck");
    assert.ok(liveAfter.rev > liveBefore.rev, "expected live title update to advance state revision");
  });

  await test("empty deck navigation stays in range", async () => {
    let response = await hostFetch(base, cookie, "/api/host/presentation/start", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`start failed: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "next" }),
    });
    if (response.status !== 200) assert.fail(`next failed: ${await response.text()}`);
    assert.equal((await response.json()).presentation.currentIndex, 0);
    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "prev" }),
    });
    if (response.status !== 200) assert.fail(`prev failed: ${await response.text()}`);
    assert.equal((await response.json()).presentation.currentIndex, 0);
  });

  await test("controller interactions honor the write-in toggle", async () => {
    let response = await hostFetch(base, cookie, "/api/presentation/interaction", {
      method: "POST",
      body: JSON.stringify({
        mode: "poll",
        title: "Controller write-in test",
        question: "Write-ins?",
        options: ["A", "B"],
        durationSec: 0,
        allowCustom: false,
      }),
    });
    if (response.status !== 200) assert.fail(`interaction failed: ${await response.text()}`);
    response = await fetch(base + "/api/state");
    const state = (await response.json()).state;
    assert.equal(state.round.allowCustom, false);
    await hostFetch(base, cookie, "/api/presentation/interaction/end", {
      method: "POST",
      body: "{}",
    });
  });

  await test("survey questions keep their own write-in flags", async () => {
    let response = await hostFetch(base, cookie, "/api/host/survey/start", {
      method: "POST",
      body: JSON.stringify({
        title: "Write-in flags",
        durationSec: 0,
        questions: [
          { question: "One?", options: ["A", "B"], allowCustom: false },
          { question: "Two?", options: ["C", "D"], allowCustom: true },
        ],
      }),
    });
    if (response.status !== 200) assert.fail(`survey failed: ${await response.text()}`);
    response = await fetch(base + "/api/state");
    const survey = (await response.json()).state.survey;
    assert.deepEqual(
      survey.questions.map((question) => question.allowCustom),
      [false, true],
    );
    await hostFetch(base, cookie, "/api/host/reset", { method: "POST", body: "{}" });
  });

  await test("derived room phase follows the interaction", async () => {
    let response = await fetch(base + "/api/state");
    let state = (await response.json()).state;
    assert.equal(state.phase, "idle");
    assert.deepEqual(state.interaction, { kind: null, phase: "none", active: false });

    response = await hostFetch(base, cookie, "/api/host/open", {
      method: "POST",
      body: JSON.stringify({ mode: "poll", question: "Phase?", options: ["A", "B"], durationSec: 0 }),
    });
    if (response.status !== 200) assert.fail(`open failed: ${await response.text()}`);
    const opened = await response.json();
    assert.ok(Number.isInteger(opened.rev) && opened.rev > 0, "action response should include a revision");
    response = await fetch(base + "/api/state");
    state = (await response.json()).state;
    assert.equal(state.phase, "poll_open");
    assert.deepEqual(state.interaction, { kind: "poll", phase: "open", active: true });

    response = await hostFetch(base, cookie, "/api/host/reveal", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`reveal failed: ${await response.text()}`);
    const revealed = await response.json();
    assert.ok(Number.isInteger(revealed.rev) && revealed.rev >= opened.rev);
    response = await fetch(base + "/api/state");
    state = (await response.json()).state;
    assert.equal(state.phase, "poll_revealed");
    assert.deepEqual(state.interaction, { kind: "poll", phase: "revealed", active: false });

    response = await hostFetch(base, cookie, "/api/host/reset", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`reset failed: ${await response.text()}`);
    const reset = await response.json();
    assert.ok(Number.isInteger(reset.rev) && reset.rev >= revealed.rev);
    assert.equal(reset.state.presentation.activeView, "slides");
  });

  await test("controller end interaction closes a survey and keeps results", async () => {
    let response = await hostFetch(base, cookie, "/api/host/survey/start", {
      method: "POST",
      body: JSON.stringify({
        title: "Keep results",
        durationSec: 0,
        questions: [{ question: "Keep?", options: ["A", "B"], allowCustom: false }],
      }),
    });
    if (response.status !== 200) assert.fail(`survey failed: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/presentation/interaction/end", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`end interaction failed: ${await response.text()}`);
    const state = (await response.json()).state;
    assert.equal(state.phase, "survey_closed");
    assert.equal(state.interaction.active, false);
    assert.equal(state.presentation.activeView, "slides");
    assert.equal(state.survey.status, "closed");
    assert.equal(state.survey.results.length, 1);
    await hostFetch(base, cookie, "/api/host/reset", { method: "POST", body: "{}" });
  });

  await test("explicit end-room closes an open survey and ends the room", async () => {
    let response = await hostFetch(base, cookie, "/api/host/survey/start", {
      method: "POST",
      body: JSON.stringify({
        title: "End room",
        durationSec: 0,
        questions: [{ question: "End?", options: ["A", "B"], allowCustom: false }],
      }),
    });
    if (response.status !== 200) assert.fail(`survey failed: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/host/end-room", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`end-room failed: ${await response.text()}`);
    const state = (await response.json()).state;
    assert.equal(state.survey, null);
    assert.equal(state.phase, "ended");
    assert.equal(state.closed, true);
    assert.equal(state.interaction.active, false);
  });

  await test("ending a closed survey ends the room", async () => {
    let response = await hostFetch(base, cookie, "/api/host/survey/start", {
      method: "POST",
      body: JSON.stringify({
        title: "End after close",
        durationSec: 0,
        questions: [{ question: "Done?", options: ["A", "B"], allowCustom: false }],
      }),
    });
    if (response.status !== 200) assert.fail(`survey failed: ${await response.text()}`);
    response = await hostFetch(base, cookie, "/api/host/end", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`close failed: ${await response.text()}`);
    let state = (await response.json()).state;
    assert.equal(state.phase, "survey_closed");
    assert.equal(state.survey.status, "closed");

    response = await hostFetch(base, cookie, "/api/host/end", { method: "POST", body: "{}" });
    if (response.status !== 200) assert.fail(`second end failed: ${await response.text()}`);
    state = (await response.json()).state;
    assert.equal(state.survey, null);
    assert.equal(state.phase, "ended");
    assert.equal(state.closed, true);
    assert.equal(state.presentation.status, "live");
    assert.equal(state.presentation.activeView, "slides");
  });

  await test("resuming a live deck reopens the room", async () => {
    let response = await hostFetch(base, cookie, "/api/host/end", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`end failed: ${await response.text()}`);
    assert.equal((await response.json()).state.closed, true);

    response = await hostFetch(base, cookie, "/api/host/presentation/start", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`resume failed: ${await response.text()}`);
    response = await fetch(base + "/api/state");
    let state = (await response.json()).state;
    assert.equal(state.presentation.status, "live");
    assert.equal(state.closed, false);

    await hostFetch(base, cookie, "/api/host/end", { method: "POST", body: "{}" });
    response = await hostFetch(base, cookie, "/api/presentation/interaction", {
      method: "POST",
      body: JSON.stringify({
        mode: "poll",
        question: "Still open?",
        options: ["Yes", "No"],
        durationSec: 0,
      }),
    });
    if (response.status !== 200) assert.fail(`interaction failed: ${await response.text()}`);
    response = await fetch(base + "/api/state");
    state = (await response.json()).state;
    assert.equal(state.closed, false);
    assert.equal(Boolean(state.round), true);

    response = await hostFetch(base, cookie, "/api/presentation/interaction/end", {
      method: "POST",
      body: "{}",
    });
    if (response.status !== 200) assert.fail(`back to slides failed: ${await response.text()}`);
    response = await fetch(base + "/api/state");
    state = (await response.json()).state;
    assert.equal(state.closed, false);
    assert.equal(Boolean(state.round), false);
    assert.equal(state.presentation.status, "live");
  });

  await test("poll state survives a server restart", async () => {
    const restartPort = await findFreePort();
    const restartDir = fs.mkdtempSync(path.join(os.tmpdir(), "room-check-restart-"));
    let restartServer = await startServer(restartPort, restartDir);
    let restartCookie = "";
    let roundId = "";
    try {
      let response = await fetch(restartServer.base + "/api/host/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupCode: restartServer.setupCode,
          password: "restart-test-password-123",
        }),
      });
      assert.equal(response.status, 201);
      restartCookie = (response.headers.get("set-cookie") || "").split(";")[0];
      response = await hostFetch(restartServer.base, restartCookie, "/api/host/open", {
        method: "POST",
        body: JSON.stringify({
          mode: "poll",
          question: "Survive?",
          options: ["Yes", "No"],
          durationSec: 0,
        }),
      });
      assert.equal(response.status, 200);
      roundId = (await response.json()).roundId;
      await wait(250);
      await stopServer(restartServer);
      restartServer = null;

      restartServer = await startServer(restartPort, restartDir, {}, { allowExisting: true });
      response = await fetch(restartServer.base + "/api/state");
      const restored = await response.json();
      assert.equal(restored.state.round.id, roundId);
      assert.equal(restored.state.phase, "poll_open");
    } finally {
      if (restartServer) await stopServer(restartServer);
      fs.rmSync(restartDir, { recursive: true, force: true });
    }
  });

  await test("PUBLIC_URL does not force Secure cookies on HTTP", async () => {
    const securePort = await findFreePort();
    const secureDir = fs.mkdtempSync(path.join(os.tmpdir(), "room-check-cookie-"));
    const secureServer = await startServer(securePort, secureDir, {
      PUBLIC_URL: "https://example.test",
    });
    try {
      const response = await fetch(secureServer.base + "/api/host/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupCode: secureServer.setupCode,
          password: "cookie-test-password-123",
        }),
      });
      assert.equal(response.status, 201);
      const setCookie = response.headers.get("set-cookie") || "";
      assert.doesNotMatch(setCookie, /;\s*Secure/i);
    } finally {
      await stopServer(secureServer);
      fs.rmSync(secureDir, { recursive: true, force: true });
    }
  });

  await test("guest and presenter profiles save, validate and clear", async () => {
    const playerId = "profile-test-player-123456";
    let response = await fetch(base + "/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId, name: "A", avatar: "🦊", color: "coral" }),
    });
    assert.equal(response.status, 400);

    response = await fetch(base + "/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId, name: "Asha", avatar: "🦊", color: "coral" }),
    });
    assert.equal(response.status, 200);
    let payload = await response.json();
    assert.equal(payload.profile.name, "Asha");
    assert.equal(payload.profile.avatar, "🦊");
    assert.equal(payload.you.profile.name, "Asha");

    response = await fetch(base + `/api/state?playerId=${playerId}`);
    payload = await response.json();
    assert.equal(payload.you.profile.name, "Asha");

    response = await fetch(base + "/api/host/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Rashid", avatar: "🎤", color: "blue" }),
    });
    assert.equal(response.status, 401);

    response = await hostFetch(base, cookie, "/api/host/profile", {
      method: "POST",
      body: JSON.stringify({ name: "Rashid", avatar: "🎤", color: "blue" }),
    });
    assert.equal(response.status, 200);
    payload = await response.json();
    assert.equal(payload.hostProfile.name, "Rashid");
    const room = await (await fetch(base + "/api/state")).json();
    assert.equal(room.state.hostProfile.name, "Rashid");

    response = await fetch(base + "/api/profile", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerId }),
    });
    assert.equal(response.status, 200);
    payload = await response.json();
    assert.equal(payload.you, null);
  });

  await test("office presentation import validates auth and file type", async () => {
    let response = await fetch(base + "/api/host/presentation/import-office", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent("deck.pptx"),
      },
      body: Buffer.from("PK\\x03\\x04"),
    });
    assert.equal(response.status, 401);

    response = await hostFetch(base, cookie, "/api/host/presentation/import-office", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent("deck.txt"),
      },
      body: Buffer.from("hello"),
    });
    assert.equal(response.status, 415);

    response = await hostFetch(base, cookie, "/api/host/presentation/import-office", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent("deck.pptx"),
      },
      body: Buffer.from("not a zip"),
    });
    assert.equal(response.status, 400);
  });

  await test("rich presentation import serves the player and syncs state", async () => {
    let response = await hostFetch(base, cookie, "/api/host/presentation/close", {
      method: "POST",
      body: "{}",
    });
    assert.equal(response.status, 200);
    response = await hostFetch(base, cookie, "/api/host/presentation/reopen", {
      method: "POST",
      body: "{}",
    });
    assert.equal(response.status, 200);

    const buf = fs.readFileSync(path.join(root, "tests", "fixtures", "rich-deck.pptx"));
    response = await hostFetch(base, cookie, "/api/host/presentation/import-rich", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent("rich-deck.pptx"),
      },
      body: buf,
    });
    if (response.status !== 201) assert.fail(`rich import failed: ${response.status} ${await response.text()}`);
    const payload = await response.json();
    assert.equal(payload.presentation.kind, "rich");
    assert.equal(payload.presentation.slideCount, 4);
    assert.ok(payload.presentation.rich.version);
    assert.equal(payload.presentation.slides.length, 0);
    const token = payload.token;
    const presentationId = payload.presentation.id;

    response = await fetch(`${base}/api/presentation/rich/${presentationId}`);
    assert.equal(response.status, 401);
    response = await fetch(`${base}/api/presentation/rich/${presentationId}?token=${encodeURIComponent(token)}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /text\/html/);
    assert.match(response.headers.get("content-security-policy") || "", /default-src 'none'/);
    assert.match(response.headers.get("content-security-policy") || "", /frame-ancestors 'self'/);
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    const html = await response.text();
    assert.match(html, /pptxPlayer/);
    assert.match(html, /roomcheck-rich/);
    assert.match(html, /setupAnimatedGifs/);
    assert.match(html, /roomcheck-hide-notes/);

    response = await hostFetch(base, cookie, "/api/host/presentation/start", {
      method: "POST",
      body: "{}",
    });
    assert.equal(response.status, 200);
    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "next" }),
    });
    assert.equal(response.status, 200);
    let state = await response.json();
    assert.equal(state.presentation.richCommand.action, "next");
    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "prev" }),
    });
    assert.equal(response.status, 200);
    state = await response.json();
    assert.deepEqual(
      state.presentation.richCommands.map((command) => command.action),
      ["goto", "next", "prev"],
    );

    response = await hostFetch(base, cookie, "/api/presentation/rich/sync", {
      method: "POST",
      body: JSON.stringify({
        index: 1,
        step: 2,
        steps: 3,
        actions: [
          { id: "s1:link:0", kind: "link", label: "Docs", linkType: "external", url: "https://example.com/docs" },
          { id: "s1:link:1", kind: "link", label: "Jump", linkType: "slide", slide: 2 },
          { id: "s1:media:0", kind: "media", label: "Clip", media: "video", playing: false, duration: 2.2 },
          { id: "s1:trigger:0", kind: "trigger", label: "Reveal", triggerIndex: 0 },
          { id: "bad", kind: "link", label: "Bad", linkType: "external", url: "javascript:alert(1)" },
        ],
        notes: "Line 1\r\nLine 2\n\nLine 4",
      }),
    });
    assert.equal(response.status, 200);
    state = await response.json();
    assert.equal(state.presentation.currentIndex, 1);
    assert.equal(state.presentation.rich.step, 2);
    assert.equal(state.presentation.rich.steps, 3);
    assert.equal(state.presentation.rich.actions.length, 4);
    assert.equal(state.presentation.rich.actions[0].url, "https://example.com/docs");
    assert.equal(state.presentation.rich.actions[2].duration, 2.2);
    assert.equal(state.presentation.rich.notes, "Line 1\nLine 2\n\nLine 4");
    const audienceState = await (await fetch(base + "/api/state")).json();
    assert.equal(audienceState.state.presentation.rich, undefined, "public state must not expose slide notes");
    assert.equal(JSON.stringify(audienceState).includes("Line 4"), false);

    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "activate", itemId: "s1:media:0" }),
    });
    assert.equal(response.status, 200);
    state = await response.json();
    assert.equal(state.presentation.richCommand.action, "activate");
    assert.equal(state.presentation.richCommand.itemId, "s1:media:0");

    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "activate", itemId: "s1:media:0", mediaAction: "seek", value: 1.2 }),
    });
    assert.equal(response.status, 200);
    state = await response.json();
    assert.equal(state.presentation.richCommand.mediaAction, "seek");
    assert.equal(state.presentation.richCommand.value, 1.2);

    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "activate", itemId: "s1:media:0", mediaAction: "seek", value: -1 }),
    });
    assert.equal(response.status, 400);

    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "activate", itemId: "missing" }),
    });
    assert.equal(response.status, 409);

    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "goto", index: 1 }),
    });
    assert.equal(response.status, 200);
    state = await response.json();
    assert.equal(state.presentation.rich.actions.length, 4);
    response = await hostFetch(base, cookie, "/api/presentation/control", {
      method: "POST",
      body: JSON.stringify({ action: "goto", index: 0 }),
    });
    assert.equal(response.status, 200);
    state = await response.json();
    assert.equal(state.presentation.rich.actions.length, 0);

    response = await hostFetch(base, cookie, "/api/host/presentation/slides", {
      method: "POST",
      headers: { "Content-Type": "image/png", "X-Slide-Name": "blocked" },
      body: fs.readFileSync(path.join(root, "tests", "fixtures", "slide-1.png")),
    });
    assert.equal(response.status, 409);
  });

  await test("logout requires host auth", async () => {
    const response = await fetch(base + "/api/host/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, 401);
  });

  await test("logout revokes previously copied host cookies", async () => {
    let response = await hostFetch(base, cookie, "/api/host/logout", {
      method: "POST",
      body: "{}",
    });
    assert.equal(response.status, 200);
    response = await hostFetch(base, cookie, "/api/host/state");
    assert.equal(response.status, 401);
    response = await fetch(base + "/api/host/me", { headers: { Cookie: cookie } });
    assert.equal((await response.json()).authed, false);
  });

  console.log(`\nunit: ${passed} passed.`);
} finally {
  await stopServer(server);
  fs.rmSync(dataDir, { recursive: true, force: true });
}
