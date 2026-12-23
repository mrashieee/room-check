/*
 * Room Check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Tunnel, bin, install } from "cloudflared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const port = Number(process.env.PORT || 3000);
const bind = process.env.BIND_ADDRESS || "0.0.0.0";
const tunnelHost = bind === "0.0.0.0" ? "127.0.0.1" : bind === "::" ? "::1" : bind;
const localUrl = `http://${tunnelHost.includes(":") ? `[${tunnelHost}]` : tunnelHost}:${port}`;
const startedAt = Date.now();

const tunnelToken = String(process.env.CLOUDFLARE_TUNNEL_TOKEN || "").trim();
const stablePublicUrl = String(process.env.PUBLIC_URL || "").trim().replace(/\/+$/, "");

let tunnel = null;
let server = null;
let shuttingDown = false;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timestamp() {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

function elapsed() {
  const total = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return minutes ? `${minutes}m ${seconds}s` : `${total}s`;
}

function log(message = "") {
  console.log(`[${timestamp()} +${elapsed()}] ${message}`);
}

function warn(message = "") {
  console.warn(`[${timestamp()} +${elapsed()}] ${message}`);
}

function logError(message = "") {
  console.error(`[${timestamp()} +${elapsed()}] ${message}`);
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (tunnel) {
    try {
      tunnel.stop();
    } catch {
      // Already stopped.
    }
  }
  if (server && !server.killed) {
    server.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 1200).unref();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function ensureCloudflared() {
  if (fs.existsSync(bin)) return;
  console.log("");
  log("Downloading the Cloudflare tunnel helper (one time only)…");
  await install(bin);
  if (!fs.existsSync(bin)) {
    throw new Error("Cloudflare tunnel helper did not install.");
  }
  log("Cloudflare tunnel helper downloaded.");
}

function waitForTunnel(tunnelProcess) {
  return new Promise((resolve, reject) => {
    let url = null;
    let connected = false;

    const cleanup = () => {
      clearTimeout(timeout);
      tunnelProcess.off("url", onUrl);
      tunnelProcess.off("connected", onConnected);
      tunnelProcess.off("error", onError);
      tunnelProcess.off("exit", onExit);
    };

    const finishIfReady = () => {
      if (!url || !connected) return;
      cleanup();
      resolve(url);
    };

    const fail = (error) => {
      cleanup();
      reject(error);
    };

    const onUrl = (value) => {
      url = value;
      log(`Public URL received: ${value}`);
      finishIfReady();
    };

    const onConnected = () => {
      connected = true;
      log("Tunnel connected to Cloudflare.");
      finishIfReady();
    };

    const onError = (error) => fail(error);

    const onExit = (code) => {
      if (shuttingDown) return;
      fail(new Error(`Cloudflare tunnel exited early (code ${code ?? "unknown"}).`));
    };

    const timeout = setTimeout(() => {
      fail(new Error("The Cloudflare tunnel did not connect in time."));
    }, 60_000);

    tunnelProcess.on("url", onUrl);
    tunnelProcess.on("connected", onConnected);
    tunnelProcess.on("error", onError);
    tunnelProcess.on("exit", onExit);
  });
}

function startNamedTunnel(token, publicUrl) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["tunnel", "--no-autoupdate", "run", "--token", token], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let connected = false;
    let stdoutBuffer = "";
    let stderrBuffer = "";

    const onLine = (line) => {
      if (!line) return;
      if (/registered tunnel connection/i.test(line)) {
        if (!connected) {
          connected = true;
          cleanup();
          resolve(child);
        }
        log("Named tunnel connected to Cloudflare.");
        return;
      }
      if (/error|failed|invalid|unauthorized/i.test(line)) {
        warn(line.toLowerCase().includes("token") ? "Cloudflare reported a tunnel token problem." : `cloudflared: ${line}`);
      }
    };
    const consume = (source) => (chunk) => {
      const next = source === "stdout" ? stdoutBuffer + chunk.toString() : stderrBuffer + chunk.toString();
      const lines = next.split(/\r?\n/);
      const rest = lines.pop() || "";
      if (source === "stdout") stdoutBuffer = rest;
      else stderrBuffer = rest;
      for (const line of lines) onLine(line.trim());
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout?.off("data", onStdout);
      child.stderr?.off("data", onStderr);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    const onStdout = consume("stdout");
    const onStderr = consume("stderr");
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onExit = (code) => {
      if (shuttingDown) return;
      cleanup();
      reject(new Error(`Cloudflare named tunnel exited early (code ${code ?? "unknown"}). Check CLOUDFLARE_TUNNEL_TOKEN and PUBLIC_URL.`));
    };
    const timeout = setTimeout(() => {
      cleanup();
      if (connected) return;
      reject(new Error(`The named tunnel did not connect in time. Check that ${publicUrl} is routed to this tunnel.`));
    }, 60_000);

    child.stdout?.on("data", onStdout);
    child.stderr?.on("data", onStderr);
    child.on("error", onError);
    child.on("exit", onExit);
    child.stop = () => {
      if (child.exitCode === null) child.kill("SIGTERM");
    };
  });
}

async function publicLinkHealthy(url) {
  try {
    const response = await fetch(url + "/healthz", {
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": "room-check-startup-check" },
    });
    if (!response.ok) return false;
    const payload = await response.json();
    return payload?.ok === true;
  } catch {
    return false;
  }
}

async function verifyPublicLink(url) {
  console.log("");
  log("Waiting for the public link to propagate…");
  const deadline = Date.now() + 120_000;
  let successes = 0;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt += 1;
    if (await publicLinkHealthy(url)) {
      successes += 1;
      log(`Health check ${attempt}: ok (${successes}/3).`);
      if (successes >= 3) return true;
    } else {
      successes = 0;
      log(`Health check ${attempt}: not ready yet.`);
    }
    await delay(2000);
  }
  return false;
}

function portIsFree(port, host) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen({ port, host }, () => {
      probe.close(() => resolve(true));
    });
  });
}

async function main() {
  let url;
  if (!(await portIsFree(port, bind))) {
    logError(`Port ${port} is already in use. Stop the existing Room Check server or set PORT.`);
    shutdown(1);
    return;
  }
  try {
    await ensureCloudflared();

    if (tunnelToken) {
      if (!stablePublicUrl) {
        throw new Error("Set PUBLIC_URL to the tunnel hostname (for example https://room.example.com) when using CLOUDFLARE_TUNNEL_TOKEN.");
      }
      console.log("");
      log(`Starting named Cloudflare tunnel for ${stablePublicUrl}…`);
      tunnel = await startNamedTunnel(tunnelToken, stablePublicUrl);
      url = stablePublicUrl;
    } else if (stablePublicUrl) {
      console.log("");
      log(`PUBLIC_URL is set to ${stablePublicUrl}.`);
      log("No new tunnel will be opened; make sure your reverse proxy or existing tunnel points to this port.");
      url = stablePublicUrl;
    } else {
      console.log("");
      log("Opening a temporary public link…");
      log("This link changes each run. Set CLOUDFLARE_TUNNEL_TOKEN and PUBLIC_URL for a stable link.");
      log("This can take a few seconds.");

      tunnel = Tunnel.quick(localUrl, { "--no-autoupdate": true });
      url = await waitForTunnel(tunnel);
    }
  } catch (error) {
    console.error("");
    logError("Could not open a public link.");
    logError(error.message);
    console.error("");
    logError("You can still use Room Check on the same Wi-Fi with: npm start");
    logError("Or set PUBLIC_URL to a URL you already have.");
    console.error("");
    shutdown(1);
    return;
  }

  log(`Tunnel ready. Starting Room Check on ${localUrl}…`);

  server = spawn(process.execPath, ["--env-file-if-exists=.env", "server.mjs"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      PUBLIC_URL: url,
    },
  });

  server.on("exit", (code) => {
    if (!shuttingDown) {
      log("Room Check stopped.");
    }
    shutdown(code ?? 0);
  });

  server.on("error", (error) => {
    logError(`Could not start Room Check: ${error.message}`);
    shutdown(1);
  });

  tunnel?.on("exit", (code) => {
    if (shuttingDown) return;
    logError("The public tunnel closed unexpectedly. Stop and run npm run share again.");
    if (server && !server.killed) server.kill("SIGTERM");
    shutdown(1);
  });

  const verified = await verifyPublicLink(url);
  if (shuttingDown) return;

  if (verified) {
    log("Public link verified and ready:");
    console.log("  " + url);
    log("Keep this terminal open for the whole event.");
  } else {
    warn("The public link is taking longer than expected to come online.");
    warn("It may become available shortly:");
    console.log("  " + url);
    warn("If it does not work, restart with: npm run share");
  }
}

main();
