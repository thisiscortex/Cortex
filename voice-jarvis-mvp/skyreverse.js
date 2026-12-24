// Skyreverse screen actor for Voice Jarvis MVP.
//
// Spawns the Rust skyreverse binary (always-execute computer-use) when the
// operator explicitly opts in. Permission gates, checked in order:
//   1. JARVIS_SCREEN_ACTION=1 in the server env (operator opt-in).
//   2. The skyreverse binary exists and is executable.
//   3. No other screen action is running (single-flight: two drivers would
//      fight over the same mouse and keyboard).
// Token safety: skyreverse reads ~/.codex/auth.json itself and never prints
// the token; this module only forwards its stdout/stderr tail.

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const DEFAULT_BIN = path.join(
  __dirname,
  "..",
  "native",
  "skyreverse",
  "target",
  "release",
  process.platform === "win32" ? "skyreverse.exe" : "skyreverse"
);

function binaryPath() {
  return process.env.SKYREVERSE_BIN || DEFAULT_BIN;
}

let current = null; // { child, startedAt } | null

function gateStatus() {
  if (process.env.JARVIS_SCREEN_ACTION !== "1") {
    return {
      enabled: false,
      code: "OFF",
      reason: "screen actions are off (set JARVIS_SCREEN_ACTION=1 to enable)",
    };
  }
  const bin = binaryPath();
  try {
    fs.accessSync(bin, fs.constants.X_OK);
  } catch {
    return {
      enabled: false,
      code: "MISSING",
      reason: `skyreverse binary not executable at ${bin} (cargo build --release it first)`,
    };
  }
  if (current) {
    return {
      enabled: false,
      code: "BUSY",
      reason: "a screen action is already running",
    };
  }
  return { enabled: true, code: "READY", reason: "ready", bin };
}

// Runs one screen session to completion. Resolves (never rejects) with
// { ok, exitCode, log } where log is the bounded tail of the child output.
function runScreenAction(prompt, { wait = 60, mic = false } = {}) {
  const gate = gateStatus();
  if (!gate.enabled) {
    const err = new Error(gate.reason);
    err.code = gate.code;
    throw err;
  }
  const waitSecs = Math.max(5, Math.min(600, Number(wait) || 60));
  const args = [
    "--screen",
    "--prompt",
    prompt,
    "--wait",
    String(waitSecs),
    "--i-accept-risk",
  ];
  if (mic) args.push("--mic");
  return new Promise((resolve) => {
    // Detached so stopScreenAction can signal the whole process group:
    // a bare child.kill() only reaches the wrapper, leaving grandchildren
    // (capture helpers, encoders) running.
    const child = spawn(gate.bin, args, {
      detached: process.platform !== "win32",
      windowsHide: true,
      timeout: (waitSecs + 30) * 1000, // SIGTERM past the session budget
    });
    current = { child, startedAt: Date.now() };
    let out = "";
    let errText = "";
    const cap = (s) => (s.length > 20000 ? s.slice(-20000) : s);
    child.stdout.on("data", (d) => {
      out = cap(out + d);
    });
    child.stderr.on("data", (d) => {
      errText = cap(errText + d);
    });
    child.on("error", (e) => {
      current = null;
      resolve({ ok: false, exitCode: null, log: `spawn failed: ${e.message}` });
    });
    child.on("close", (code) => {
      current = null;
      const log = (out + (errText ? "\n[stderr]\n" + errText : ""))
        .trim()
        .slice(-8000);
      resolve({ ok: code === 0, exitCode: code, log });
    });
  });
}

// Interrupts the running screen action (skyreverse exits cleanly on SIGINT).
// Signals the whole process group so helpers spawned by the child die too.
// Returns true when there was something to stop.
function stopScreenAction() {
  if (!current) return false;
  const { child } = current;
  try {
    if (process.platform === "win32") return child.kill();
    if (child.pid !== undefined) process.kill(-child.pid, "SIGINT");
    else child.kill("SIGINT");
  } catch {
    try {
      child.kill("SIGINT");
    } catch {
      /* already gone */
    }
  }
  return true;
}

module.exports = { binaryPath, gateStatus, runScreenAction, stopScreenAction };
