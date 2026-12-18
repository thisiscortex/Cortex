import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared latest-frame cache for the screen stream: one publisher captures,
// every MCP server process reads. This is what makes voice turns smooth —
// the screenshot tool serves a warm frame in milliseconds instead of paying
// ~400 ms for a fresh screencapture on every step.
const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function streamDir() {
  return process.env.CORTEX_SCREEN_STREAM_DIR || '/private/tmp/computer-screen-stream';
}
export function streamSocketPath() {
  return path.join(streamDir(), 'screen.sock');
}
function latestPath() { return path.join(streamDir(), 'latest.png'); }
function digestPath() { return path.join(streamDir(), 'digest.txt'); }
function heartbeatPath() { return path.join(streamDir(), 'heartbeat.txt'); }
function pidPath() { return path.join(streamDir(), 'publisher.pid'); }

function ensureDir() {
  try { fs.mkdirSync(streamDir(), { recursive: true }); } catch {}
}

function atomicWrite(file, bytes) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, file);
}

export function writeCacheFrame({ digest, bytes }) {
  try {
    ensureDir();
    if (bytes && bytes.length > 0) atomicWrite(latestPath(), bytes);
    if (digest) atomicWrite(digestPath(), String(digest));
    return true;
  } catch {
    return false;
  }
}

export function writeHeartbeat() {
  try {
    ensureDir();
    atomicWrite(heartbeatPath(), String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

export function claimPublisherPid() {
  try {
    ensureDir();
    atomicWrite(pidPath(), String(process.pid));
    return true;
  } catch {
    return false;
  }
}

export function publisherAlive() {
  try {
    const raw = fs.readFileSync(pidPath(), 'utf8').trim();
    const pid = Number(raw);
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Fresh warm frame, or null when the stream is missing/stale/unreadable. */
export function readCache(maxAgeMs = 1500) {
  try {
    const hb = Number(fs.readFileSync(heartbeatPath(), 'utf8').trim());
    if (!Number.isFinite(hb) || Date.now() - hb > maxAgeMs) return null;
    const digest = fs.readFileSync(digestPath(), 'utf8').trim();
    if (!digest) return null;
    const bytes = fs.readFileSync(latestPath());
    if (!bytes || bytes.length === 0) return null;
    // mtime is when the publisher finished writing the frame; the capture began
    // somewhat earlier, so callers compare it against a lag allowance.
    let capturedAt = hb;
    try { capturedAt = fs.statSync(latestPath()).mtimeMs; } catch {}
    return { bytes, digest, ageMs: Date.now() - hb, capturedAt };
  } catch {
    return null;
  }
}

/**
 * Extra env for the publisher child. The Next/Electron server runs under the
 * app binary, not a shell Node: without ELECTRON_RUN_AS_NODE the spawned
 * helper would boot Electron instead of running the publisher script.
 */
export function publisherSpawnEnv(env = process.env) {
  return { ...env, ELECTRON_RUN_AS_NODE: '1' };
}

export function ensurePublisher({ ttlSec = 120, fps = 2 } = {}) {
  if (publisherAlive()) return 'already-running';
  try {
    ensureDir();
    const child = spawn(
      process.execPath,
      [path.join(ROOT, 'screen-stream-run.mjs'), '--ttl', String(ttlSec), '--fps', String(fps)],
      { stdio: 'ignore', detached: true, env: publisherSpawnEnv() },
    );
    if (typeof child.unref === 'function') child.unref();
    return 'started';
  } catch {
    return 'failed';
  }
}

export const FRAME_CAPTURE_LAG_MS = 250;

/** True when a cached frame was captured after the last input (see server.mjs). */
export function frameIsFresh(cached, lastMutationAt, lagMs = FRAME_CAPTURE_LAG_MS) {
  if (!lastMutationAt || lastMutationAt <= 0) return true;
  return Number(cached?.capturedAt) >= lastMutationAt + lagMs;
}
