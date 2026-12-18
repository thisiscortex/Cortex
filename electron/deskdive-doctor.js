'use strict';
// `deskdive doctor --json` is the only place DeskDive reports Input Monitoring
// (its physical-takeover detector). It is slow-ish and checks model routes we do
// not use, so it runs on demand for the setup panel and the result is cached.
const { execFile: nodeExecFile } = require('node:child_process');
const os = require('node:os');

const WANTED = { 'Physical input monitoring': 'inputMonitoring', 'Input injection': 'inputInjection' };
const ENV_ALLOWLIST = ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'SYSTEMROOT', 'WINDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'];

/** Reduce a doctor report to the two checks Cortex surfaces. Unknown shape -> null. */
function parseDoctor(stdout) {
  let report;
  try { report = JSON.parse(stdout); } catch { return null; }
  if (!report || !Array.isArray(report.checks)) return null;
  const result = {};
  for (const check of report.checks) {
    const key = WANTED[check?.name];
    if (key) result[key] = { ok: check.ok === true, detail: String(check.detail ?? '').slice(0, 200), fix: typeof check.fix === 'string' ? check.fix.slice(0, 300) : null };
  }
  return result.inputMonitoring || result.inputInjection ? result : null;
}

function createDeskDiveDoctor({ resolveBinary, execFile = nodeExecFile, env = process.env, now = Date.now, ttlMs = 10_000, timeoutMs = 20_000 } = {}) {
  let cached = null;
  let cachedAt = 0;
  let inflight = null;
  return function run() {
    if (cached && now() - cachedAt < ttlMs) return Promise.resolve(cached);
    if (inflight) return inflight;
    const resolved = resolveBinary();
    if (!resolved?.ok) return Promise.resolve(null);
    const childEnv = {};
    for (const key of ENV_ALLOWLIST) if (env[key] !== undefined) childEnv[key] = env[key];
    inflight = new Promise((resolve) => {
      execFile(resolved.binaryPath, ['doctor', '--json'], { cwd: os.tmpdir(), env: childEnv, timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout) => {
        // doctor exits non-zero when a check fails but still prints the report.
        const parsed = parseDoctor(String(stdout || ''));
        if (parsed) { cached = parsed; cachedAt = now(); }
        resolve(parsed);
      });
    }).finally(() => { inflight = null; });
    return inflight;
  };
}

module.exports = { createDeskDiveDoctor, parseDoctor };
