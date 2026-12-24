/*
 * Room Check
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import dns from "node:dns/promises";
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
let providerLabel = "";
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
      finishIfReady();
    };

    const onConnected = () => {
      connected = true;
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
    let lastIssue = "";
    let stdoutBuffer = "";
    let stderrBuffer = "";
    const redact = (line) => (token ? line.replaceAll(token, "[token]") : line);

    const onLine = (line) => {
      if (!line) return;
      const cleanLine = redact(line);
      if (/registered tunnel connection/i.test(cleanLine)) {
        if (!connected) {
          connected = true;
          cleanup();
          resolve(child);
        }
        return;
      }
      if (/error|failed|invalid|not valid|unauthorized/i.test(cleanLine)) {
        lastIssue = cleanLine;
        warn(cleanLine.toLowerCase().includes("token") ? `Cloudflare reported a tunnel token problem: ${cleanLine}` : `cloudflared: ${cleanLine}`);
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
      child.off("close", onExit);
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
      const detail = lastIssue ? ` Cloudflare said: ${lastIssue}` : "";
      reject(new Error(`Cloudflare named tunnel exited early (code ${code ?? "unknown"}).${detail} Check CLOUDFLARE_TUNNEL_TOKEN, PUBLIC_URL and that the tunnel Public Hostname points to http://localhost:${port}.`));
    };
    const timeout = setTimeout(() => {
      cleanup();
      if (connected) return;
      reject(new Error(`The named tunnel did not connect in time. Check that ${publicUrl} is routed to this tunnel.`));
    }, 60_000);

    child.stdout?.on("data", onStdout);
    child.stderr?.on("data", onStderr);
    child.on("error", onError);
    child.on("close", onExit);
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

async function verifyPublicLink(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let successes = 0;
  while (Date.now() < deadline) {
    if (await publicLinkHealthy(url)) {
      successes += 1;
      if (successes >= 2) return true;
    } else {
      successes = 0;
    }
    await delay(1500);
  }
  return false;
}

async function urlHostResolves(url, timeoutMs = 6_000) {
  let hostname = "";
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await dns.lookup(hostname);
      if (result?.address) return true;
    } catch {
      // Keep retrying briefly: quick-tunnel DNS records can take a moment.
    }
    await delay(750);
  }
  return false;
}

function stopTunnelHandle(handle) {
  if (!handle) return;
  try {
    if (typeof handle.stop === "function") handle.stop();
    else if (typeof handle.kill === "function") handle.kill("SIGTERM");
  } catch {
    // Already stopped.
  }
}

function startServeoTunnel() {
  return new Promise((resolve, reject) => {
    const target = tunnelHost.includes(":") ? `[${tunnelHost}]:${port}` : `${tunnelHost}:${port}`;
    const ssh = spawn(
      "ssh",
      [
        "-o", "StrictHostKeyChecking=no",
        "-o", "UserKnownHostsFile=/dev/null",
        "-o", "ServerAliveInterval=30",
        "-o", "ServerAliveCountMax=3",
        "-o", "ExitOnForwardFailure=yes",
        "-R", `80:${target}`,
        "serveo.net",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const cleanup = () => {
      clearTimeout(timer);
      ssh.stdout?.off("data", onData);
      ssh.stderr?.off("data", onData);
      ssh.off("error", onError);
      ssh.off("exit", onExit);
    };
    const onData = (chunk) => {
      output += chunk.toString();
      const match = output.match(/https:\/\/[a-z0-9.-]+\.serveousercontent\.com/i);
      if (!match) return;
      finish(() => {
        const url = match[0];
        ssh.publicUrl = url;
        ssh.stop = () => {
          if (ssh.exitCode === null) ssh.kill("SIGTERM");
        };
        resolve(ssh);
      });
    };
    const onError = (error) => finish(() => reject(error.code === "ENOENT" ? new Error("Serveo fallback needs the ssh command, but it was not found.") : error));
    const onExit = (code) => finish(() => reject(new Error(`Serveo tunnel exited early (code ${code ?? "unknown"}).`)));
    const timer = setTimeout(() => finish(() => reject(new Error("Serveo tunnel did not provide a URL in time."))), 30_000);
    ssh.stdout?.on("data", onData);
    ssh.stderr?.on("data", onData);
    ssh.on("error", onError);
    ssh.on("exit", onExit);
  });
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
      providerLabel = "named Cloudflare tunnel";
    } else if (stablePublicUrl) {
      console.log("");
      log(`PUBLIC_URL is set to ${stablePublicUrl}.`);
      log("No new tunnel will be opened; make sure your reverse proxy or existing tunnel points to this port.");
      url = stablePublicUrl;
      providerLabel = "existing PUBLIC_URL / reverse proxy";
    } else {
      console.log("");
      log("Opening a temporary public link…");
      log("This link changes each run. Set CLOUDFLARE_TUNNEL_TOKEN and PUBLIC_URL for a stable link.");

      try {
        tunnel = Tunnel.quick(localUrl, { "--no-autoupdate": true });
        const quickUrl = await waitForTunnel(tunnel);
        if (!(await urlHostResolves(quickUrl))) {
          throw new Error("Cloudflare quick-tunnel hostname did not resolve.");
        }
        url = quickUrl;
        providerLabel = "Cloudflare quick tunnel";
      } catch (error) {
        stopTunnelHandle(tunnel);
        tunnel = null;
        warn(`Cloudflare quick tunnel unavailable (${error.message}); falling back to Serveo SSH…`);
        tunnel = await startServeoTunnel();
        url = tunnel.publicUrl;
        providerLabel = "Serveo SSH tunnel";
      }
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

  const serverArgs = fs.existsSync(path.join(root, ".env"))
    ? ["--env-file-if-exists=.env", "server.mjs"]
    : ["server.mjs"];
  server = spawn(process.execPath, serverArgs, {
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
    console.log("");
    console.log("Room Check is ready");
    console.log(`  Local:  http://localhost:${port}`);
    console.log(`  Public: ${url}`);
    console.log(`  Port:   ${port}`);
    if (providerLabel) console.log(`  Tunnel: ${providerLabel}`);
    console.log("Keep this process running.");
  } else {
    warn("The public link is not reachable yet:");
    console.log("  " + url);
    if (providerLabel === "named Cloudflare tunnel") {
      warn(`Check that ${url} is routed to this named tunnel and its Public Hostname points to http://localhost:${port}.`);
    }
    warn(`Local fallback is still available at http://localhost:${port}`);
  }
}

main();
