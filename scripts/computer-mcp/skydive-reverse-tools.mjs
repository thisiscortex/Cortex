import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { appendChainedLine, elapsedMs } from './audit-chain.mjs';
import { GUARD_RUNNING, guardRefusalMessage, readGuardState } from './guard-state.mjs';
import { openDiveTranscript, parseScreenCommand, readOutcomeLabel } from './dive-transcript.mjs';
import { daemonCancel, ensureDaemonSocket, resolveDaemonSocket, runDaemonTask } from './skyreverse-daemon.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const binaryName = process.platform === 'win32' ? 'skyreverse.exe' : 'skyreverse';
const REPO_ROOT = path.resolve(HERE, '..', '..');
// Packaged layout: <resources>/skyreverse/skyreverse. Detected by presence:
// in a dev checkout the same climb lands on the repo parent, which has no
// skyreverse dir, so this never misfires outside the app bundle.
const packagedBin = () => path.resolve(HERE, '..', '..', '..', 'skyreverse', binaryName);
// Development: the crate in this checkout.
const checkoutBin = () => path.resolve(REPO_ROOT, 'native', 'skyreverse', 'target', 'release', binaryName);

const STOP_FILE_MAX_AGE_MS = 10 * 60 * 1000;
// Provider fallback: when Skyreverse itself is unusable (not merely a task
// that failed), record a marker in the same file the TS backend check reads,
// so the NEXT turn runs CUA, even for a session that picked Skyreverse. An
// account refusal holds for a day, an outage for minutes (TTLs in
// lib/skydive-reverse-entitlement.ts). A success or a new explicit pick clears it.
const AUTH_FAILURE_PATTERN = /\b40[13]\b|unauthori[sz]ed|forbidden|not entitled|access denied/i;
const OUTAGE_PATTERN = /reservation HTTP \d{3}|POST realtime|auth\.json|access_token/i;
const SWITCHED_TO_CUA =
  'Computer control switches to CUA from the next message. Nothing was done on screen. ' +
  'Tell the user to send the request again.';
const AUTH_FAILURE_WINDOW_MS = 60 * 1000;

function entitlementCachePath(env = process.env) {
  const override = String(env.SKYREVERSE_ENTITLEMENT_FILE || '').trim();
  if (override) return override;
  return path.join(os.homedir(), '.cortex-ai-sessions', 'skydive-reverse-entitlement.json');
}

function recordSkyreverseFailure(reason, env = process.env) {
  try {
    const filePath = entitlementCachePath(env);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ entitled: false, checkedAt: Date.now(), reason }));
  } catch { /* advisory only */ }
}

/** Which marker a failure log calls for; null means the provider itself is fine. */
function providerFailureReason(text) {
  if (AUTH_FAILURE_PATTERN.test(text)) return 'auth-failure';
  return OUTAGE_PATTERN.test(text) ? 'unavailable' : null;
}

function clearSkyreverseAuthFailure(env = process.env) {
  try {
    const filePath = entitlementCachePath(env);
    const record = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (record && record.entitled === false) fs.rmSync(filePath);
  } catch { /* missing or unreadable means nothing to clear */ }
}
const MAX_PROMPT_CHARS = 4000;
const MIN_WAIT_SECS = 5;
const MAX_WAIT_SECS = 600;
// Default session budget. Real tasks on a loaded machine drive 60s+ before
// the idle tail; 90s cut too many healthy runs at the knees (the model also
// burns its first ~10s just thinking). The caller can still pass 5..600.
const DEFAULT_WAIT_SECS = 240;
const STOP_POLL_MS = 1000;

const DESCRIPTION_RUN_SCREEN_TASK = [
  'Do ONE on-screen job now via the host skyreverse agent (own session, drives the real mouse/keyboard, always executes). Call directly with the request as plain TEXT `prompt`; no capability probing is needed first. Never pass voice, audio, or mic: text-only.',
  'Blocks until done (bounded by `wait_secs`, default 240, max 600), returns short JSON {ok, outcome, report, exit_code, log}. outcome `done` or `failed` is the screen agent\'s own statement in `report`; `unconfirmed` means it stopped without saying, so never claim success for it. Tell the user the outcome in one sentence. At most once per request; a second parallel call is refused while one runs.',
].join(' ');

export const SKYDIVE_REVERSE_TOOLS = [
  {
    name: 'run_screen_task',
    description: DESCRIPTION_RUN_SCREEN_TASK,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt'],
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: MAX_PROMPT_CHARS },
        wait_secs: { type: 'integer', minimum: MIN_WAIT_SECS, maximum: MAX_WAIT_SECS },
      },
    },
  },
];
const ALLOWED = new Set(SKYDIVE_REVERSE_TOOLS.map((tool) => tool.name));

/** Binary resolution: explicit env wins, then the packaged copy when present, otherwise the sibling checkout. */
export function resolveSkyreverseBin(env = process.env) {
  const override = String(env.SKYREVERSE_BIN || '').trim();
  if (override) return override;
  if (process.platform === 'win32' && path.basename(REPO_ROOT) !== 'standalone') return checkoutBin();
  try {
    fs.accessSync(packagedBin(), fs.constants.X_OK);
    return packagedBin();
  } catch {
    return checkoutBin();
  }
}

/** Capability probe: session opted in, supported host, binary executable. */
export function resolveSkydiveReverseCapability(env = process.env) {
  if (env.CC_SKYREVERSE_ENABLED !== '1') return false;
  const windows = process.platform === 'win32' && process.arch === 'x64';
  if (!windows && process.platform !== 'darwin') return false;
  const bin = resolveSkyreverseBin(env);
  if (windows && (!path.isAbsolute(bin) || !/\.exe$/i.test(bin))) return false;
  try {
    if (!fs.statSync(bin).isFile()) return false;
    fs.accessSync(bin, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const toolError = (text) => ({ content: [{ type: 'text', text: `Error: ${text}` }], isError: true });

/**
 * Appended to the prompt actually sent to the Skyreverse model (the audit
 * keeps the caller's original). The far-side model is what burns most of
 * the wall time thinking between batches, so it gets an explicit hurry-up
 * instead of us only waiting out the idle timer afterwards.
 */
export const SKYREVERSE_SPEED_SUFFIX =
  '\n\nUse as few batches as possible. There are two required steps. ' +
  '1. Perform the requested desktop actions once. Never repeat input that already succeeded. ' +
  'Never type blind: after clicking or switching apps, look at the updated screen and confirm the intended window has keyboard focus before sending any text or Enter. ' +
  'Send long typing in small batches of at most 10 lines and check the screen between batches; stop if the focus moved. ' +
  'For slow pages or apps, wait for the screen to update and only report failure after 60s of waiting for loading. ' +
  '2. Check the updated screen. Draw a text1 ink annotation at the top left of the screen. Use the exact text ' +
  '"TASK_DONE: <brief visible result>" if verified, or "TASK_FAILED: <reason>" if unsuccessful. ' +
  'This final status label is required even for a single typing action. Use the overlay only. ' +
  'Never type the label into an app or press Enter to report status.';
export function skyreversePromptFor(prompt) {
  const base = String(prompt || '').trim();
  if (!base || base.endsWith(SKYREVERSE_SPEED_SUFFIX)) return base;
  return `${base}${SKYREVERSE_SPEED_SUFFIX}`;
}

/**
 * What the calling model actually needs: reservation status, session open,
 * commands run, results sent, and how the run ended. The raw log is mostly
 * repeated ICE/STUN chatter (thousands of tokens per call); the full text
 * stays in the audit file for humans, never in the model's context.
 */
const KEEP_LOG_LINE =
  /reserve:|channel open|session\.created|computer:|COMMAND batch|RESULTS sent|idle \d+s|session\.closed|^closed$|stop\/hangup|\[trickle\]|CANH BAO|Error:|error:|Could not|failed|refused/i;
const DROP_LOG_LINE = /^\[20\d\d-|rtc_ice::|rtc_dtls::|a=candidate:|a=group:|a=mid:|a=ice-ufrag:|a=fingerprint:|a=setup:|\[offer\]|\[answer\]|\[sdp\]/;
export function summarizeLog(log) {
  const lines = String(log || '').split('\n');
  const kept = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (DROP_LOG_LINE.test(t)) continue;
    if (KEEP_LOG_LINE.test(t)) kept.push(t.length > 300 ? `${t.slice(0, 300)}…` : t);
  }
  const joined = kept.join('\n');
  // Keep the head (reservation, session open) and the tail (last commands,
  // results, exit reason): a long task's answer is at the end, and cutting
  // it off leaves the model with a truncated result it cannot verify.
  if (joined.length <= 1500) return joined;
  return `${joined.slice(0, 400)}\n…[${joined.length - 1200} chars of ICE chatter omitted]…\n${joined.slice(-800)}`;
}

function killGroup(child, signal) {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    try { child.kill(signal); } catch { /* already gone */ }
  }
}

export function createSkydiveReverseToolHandler({
  env = process.env,
  spawnImpl = spawn,
  now = Date.now,
  appendAudit = appendChainedLine,
} = {}) {
  const bin = resolveSkyreverseBin(env);
  const stopFile = env.CC_STOP_FILE || path.join(os.homedir(), '.cortex', 'computer-control.stop');
  const logFile = path.join(env.CC_LOG_DIR || path.join(os.homedir(), '.cortex', 'logs'), 'computer-control.jsonl');
  let running = null;

  function audit(entry) {
    try { appendAudit(logFile, { ts: new Date(now()).toISOString(), session: env.CC_SESSION_ID || 'unscoped', tool: 'skydive-reverse', ...entry }); } catch { /* audit must not break the call */ }
  }

  function guardError() {
    const guard = readGuardState(stopFile, STOP_FILE_MAX_AGE_MS);
    return guard.state === GUARD_RUNNING ? null : guardRefusalMessage(guard);
  }

  /**
   * Socket path: same task through the daemon instead of a CLI spawn.
   * Returns the same JSON shape ({ok, exit_code, log}) so callers cannot
   * tell which transport drove the screen. Stop-file flips cancel instantly
   * through the socket instead of the 1s group-kill poll.
   */
  async function runScreenTaskViaDaemon({ prompt, waitSecs, startedAt, socketPath }) {
    const auditBase = { action: 'run_screen_task', promptChars: prompt.length, transport: 'daemon-socket' };
    const taskId = `mcp_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
    const lines = [];
    running = { daemon: taskId };
    let reported = null;
    let actions = 0;
    let stopTimer = null;
    const stop = new AbortController();
    const transcript = openDiveTranscript(path.dirname(logFile), {
      taskId, session: env.CC_SESSION_ID || 'unscoped', prompt, now,
    });
    const finish = (outcome, report) => transcript.write({
      type: 'end', outcome, report, actions, durationMs: elapsedMs(startedAt, now()),
    });
    try {
      const res = await new Promise((resolve, reject) => {
        stopTimer = setInterval(() => {
          if (guardError()) {
            clearInterval(stopTimer);
            daemonCancel(socketPath, taskId).catch(() => {});
            resolve({ stopped: true });
            stop.abort();
          }
        }, STOP_POLL_MS);
        runDaemonTask(socketPath, {
          id: taskId,
          signal: stop.signal,
          prompt: skyreversePromptFor(prompt),
          effort: env.SKYREVERSE_EFFORT || 'medium',
          waitSecs,
          // The daemon keeps the finished session open for the same owner.
          owner: env.CC_SKYREVERSE_OWNER || env.CC_SESSION_ID || '',
          idleTimeoutMs: (waitSecs + 30) * 1000,
          onEvent: (ev) => {
            if (ev.event === 'started') lines.push(`session.created: ${ev.session_id || '?'}`);
            else if (ev.event === 'command') {
              const command = parseScreenCommand(ev.command);
              if (ev.op === 'ready') {
                const label = readOutcomeLabel(command);
                if (label) reported = label;
                else if (command && /^computer\.(move|click|drag|scroll|hold|release|press|hotkey|text)$/.test(command.type)) actions += 1;
              }
              transcript.write({ type: 'command', batch: ev.batch, command: command ?? String(ev.command || '') });
              lines.push(`COMMAND batch=${ev.batch} op=${ev.op} id=${ev.command_id} :: ${String(ev.command || '').slice(0, 200)}`);
            }
            else if (ev.event === 'results_sent') lines.push(`RESULTS sent batch=${ev.batch}`);
            else if (ev.event === 'message' && ev.kind && !/ice|rtc|sdp/i.test(ev.kind)) {
              transcript.write({ type: 'message', kind: ev.kind, text: String(ev.text || '') });
            }
          },
        }).then(resolve, reject);
      });
      clearInterval(stopTimer);
      running = null;
      if (res.stopped) {
        const guard = guardError();
        audit({ ...auditBase, ok: false, error: 'stopped', durationMs: elapsedMs(startedAt, now()) });
        finish('stopped', 'Stopped by the user.');
        return toolError(guard || 'Stopped by the user; do not resume.');
      }
      const gaveUp = reported?.outcome === 'failed';
      const failure = gaveUp ? [`Error: the screen agent gave up: ${reported.report}`] : [];
      const log = [...lines, ...failure, `done: ${res.reason || ''}`].join('\n');
      // A reported TASK_DONE stands even if the session then ended untidily.
      const ok = !gaveUp && (reported?.outcome === 'done' || res.ok === true);
      const outcome = reported?.outcome ?? (ok ? 'unconfirmed' : 'failed');
      const report = reported?.report ?? String(res.reason || '');
      finish(outcome, report);
      const exitCode = ok ? 0 : (/cancelled/.test(res.reason || '') ? 130 : 1);
      const durationMs = elapsedMs(startedAt, now());
      audit({ ...auditBase, ok, exitCode, batches: res.batches, durationMs });
      if (ok) clearSkyreverseAuthFailure(env);
      // `error: ...` is the daemon failing to run the session at all.
      const providerFailure = !ok && !res.batches && /^error/.test(res.reason || '')
        ? providerFailureReason(res.reason) : null;
      if (providerFailure) {
        recordSkyreverseFailure(providerFailure, env);
        return toolError(`Skyreverse is unavailable (${String(res.reason).slice(0, 200)}). ${SWITCHED_TO_CUA}`);
      }
      const summary = { ok, outcome, report, exit_code: exitCode, actions, log: summarizeLog(log) };
      return { content: [{ type: 'text', text: JSON.stringify(summary) }], isError: !ok };
    } catch (err) {
      if (stopTimer) clearInterval(stopTimer);
      running = null;
      finish('failed', String(err?.message || err));
      // The daemon died mid-task: report it, the next turn falls back to CLI.
      audit({ ...auditBase, ok: false, error: 'daemon_failed', durationMs: elapsedMs(startedAt, now()) });
      return toolError(`Skyreverse daemon failed mid-task (${err?.message || err}); check the screen before retrying.`);
    }
  }

  async function runScreenTask(args) {
    // Models often guess `task` first; refusing it costs a full round trip and a
    // second approval, so accept it as the same plain-text job.
    const rawPrompt = args?.prompt ?? args?.task;
    const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
    if (!prompt) return toolError('run_screen_task needs a non-empty `prompt` (plain text, no audio).');
    if (prompt.length > MAX_PROMPT_CHARS) return toolError(`\`prompt\` is over ${MAX_PROMPT_CHARS} chars; shorten the task.`);
    const waitSecs = Number.isSafeInteger(args?.wait_secs) ? args.wait_secs : DEFAULT_WAIT_SECS;
    if (waitSecs < MIN_WAIT_SECS || waitSecs > MAX_WAIT_SECS) {
      return toolError(`\`wait_secs\` must be ${MIN_WAIT_SECS}..${MAX_WAIT_SECS}.`);
    }
    const refused = guardError();
    if (refused) return toolError(refused);
    // Claim the single-flight slot synchronously, BEFORE any await (the
    // daemon probe below yields). Otherwise two calls in the same tick both
    // slip through and drive the mouse twice. The lane runners below
    // overwrite this with their own handle and always release it.
    if (running) return toolError('A screen task is already running for this session; wait for it instead of starting another.');
    running = { pending: true };
    const startedAt = now();
    // Socket first, forced: an entitled session gets a daemon (started on
    // demand when it is down) instead of silently falling back to a CLI
    // spawn per task. The one-shot CLI below stays only for the case the
    // daemon cannot be started at all.
    const socketPath = resolveDaemonSocket(env);
    const daemonOk = await ensureDaemonSocket(socketPath, {
      bin: resolveSkyreverseBin(env),
      env,
      spawnImpl,
    }).catch(() => false);
    // Stop may arrive while a cold daemon is coming up.
    const stopped = guardError();
    if (stopped) {
      running = null;
      return toolError(stopped);
    }
    if (daemonOk) {
      return runScreenTaskViaDaemon({ prompt, waitSecs, startedAt, socketPath });
    }
    // Named pipes own cancellation and single-flight on Windows. A second
    // standalone driver would bypass both and could keep typing after Stop.
    if (process.platform === 'win32') {
      running = null;
      recordSkyreverseFailure('unavailable', env);
      return toolError(`Skyreverse could not start its Windows pipe. ${SWITCHED_TO_CUA}`);
    }
    // Text only: skyreverse always runs WITHOUT --mic. Voice/audio routing
    // through this tool is not supported by design (Jarvis keeps its voice path).
    const childArgs = ['--screen', '--prompt', skyreversePromptFor(prompt), '--wait', String(waitSecs), '--i-accept-risk'];
    // Far-side brain size. Measured 22/12/2026 on the same TextEdit task:
    // medium drove it in 15 batches/22s vs low's 22 batches/52s, with the
    // same ~6s first think. Override with SKYREVERSE_EFFORT=low when the
    // account needs the cheaper brain.
    const childEnv = { ...process.env, SKYREVERSE_EFFORT: env.SKYREVERSE_EFFORT || 'medium' };
    const auditBase = { action: 'run_screen_task', promptChars: prompt.length };
    let child;
    try {
      // Detached so the watchdog/stop below reaches the whole group, not just
      // the wrapper: grandchildren (capture, encoders) must die with the run.
      // Piped stdio: without it the child inherits the MCP server's stdout
      // (which is the JSON-RPC transport) and nothing is ever captured, so
      // every run returns an empty log. RUST_LOG surfaces the ICE agent's
      // own diagnostics (pair formation, STUN traffic) through the log
      // facade; without it a failed run only says "no candidate pairs".
      child = spawnImpl(bin, childArgs, {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...childEnv, RUST_LOG: process.env.RUST_LOG || 'rtc_ice=trace,rtc=info' },
      });
    } catch (error) {
      audit({ ...auditBase, ok: false, error: 'spawn_failed', durationMs: elapsedMs(startedAt, now()) });
      running = null; // release the slot claimed up front, or every later run is refused
      recordSkyreverseFailure('unavailable', env);
      return toolError(`Could not start skyreverse: ${error?.message || String(error)}. ${SWITCHED_TO_CUA}`);
    }
    running = child;
    let out = '';
    let errText = '';
    const cap = (s) => (s.length > 20000 ? s.slice(-20000) : s);
    child.stdout?.on('data', (d) => { out = cap(out + d); });
    child.stderr?.on('data', (d) => { errText = cap(errText + d); });

    const outcome = await new Promise((resolve) => {
      let settled = false;
      const done = (result) => { if (!settled) { settled = true; resolve(result); } };
      const stopTimer = setInterval(() => {
        // Jarvis Stop mid-run: the stop file flips, so kill the group now
        // instead of letting the driver keep the mouse.
        if (guardError()) {
          clearInterval(stopTimer);
          killGroup(child, 'SIGINT');
          done({ stopped: true });
        }
      }, STOP_POLL_MS);
      const watchdog = setTimeout(() => {
        clearInterval(stopTimer); // without this the 1s poll outlives the run and the process never exits
        killGroup(child, 'SIGTERM');
        setTimeout(() => killGroup(child, 'SIGKILL'), 5000);
        done({ timedOut: true });
      }, (waitSecs + 30) * 1000);
      child.on('error', (error) => {
        clearTimeout(watchdog);
        clearInterval(stopTimer);
        done({ spawnError: error?.message || String(error) });
      });
      child.on('close', (code) => {
        clearTimeout(watchdog);
        clearInterval(stopTimer);
        done({ code });
      });
    });
    running = null;
    // Diagnosis lives at the head of the log (reservation, both SDPs, ICE
  // start); the tail is usually minutes of repeated ICE warnings.
  const rawLog = (out + (errText ? `\n[stderr]\n${errText}` : '')).trim();
  const log = rawLog.slice(0, 8000);
  // Persist the FULL log next to the audit trail (the summary above keeps
  // ICE chatter out of the model's context, but a failed screen task can
  // only be diagnosed from the complete run). Best-effort: a failed write
  // must never fail the tool call.
  let fullLogFile = null;
  try {
    fullLogFile = path.join(path.dirname(logFile), `skyreverse-${Date.now()}.log`);
    fs.writeFileSync(fullLogFile, rawLog.slice(0, 200000));
  } catch { fullLogFile = null; }
  const logFileField = fullLogFile ? { log_file: fullLogFile } : {};
    if (outcome.stopped) {
      const guard = guardError();
      audit({ ...auditBase, ok: false, error: 'stopped', durationMs: elapsedMs(startedAt, now()) });
      return toolError(guard || 'Stopped by the user; do not resume.');
    }
    if (outcome.timedOut) {
      // Keep what the binary printed: a timeout with an empty log means it
      // never got past reservation, while session.created/COMMAND lines show
      // a live session the model was too slow to finish.
      audit({ ...auditBase, ok: false, error: 'timeout', durationMs: elapsedMs(startedAt, now()), logTail: log, ...(fullLogFile ? { fullLog: fullLogFile } : {}) });
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'timeout', log: summarizeLog(log), ...logFileField }) }],
        isError: true,
      };
    }
    if (outcome.spawnError !== undefined) {
      audit({ ...auditBase, ok: false, error: 'spawn_failed', durationMs: elapsedMs(startedAt, now()) });
      recordSkyreverseFailure('unavailable', env);
      return toolError(`Could not start skyreverse: ${outcome.spawnError}. ${SWITCHED_TO_CUA}`);
    }
    const ok = outcome.code === 0;
    const durationMs = elapsedMs(startedAt, now());
    audit({ ...auditBase, ok, exitCode: outcome.code, durationMs, ...(fullLogFile ? { fullLog: fullLogFile } : {}) });
    if (ok) clearSkyreverseAuthFailure(env);
    const providerFailure = !ok && durationMs < AUTH_FAILURE_WINDOW_MS && !/COMMAND batch/.test(rawLog)
      ? providerFailureReason(log) : null;
    if (providerFailure) {
      recordSkyreverseFailure(providerFailure, env);
      return toolError(providerFailure === 'auth-failure'
        ? `Skyreverse refused the account (sign-in or tier). Tell the user their ChatGPT account needs Skyreverse access. ${SWITCHED_TO_CUA}`
        : `Skyreverse is unavailable right now. ${SWITCHED_TO_CUA}`);
    }
    return { content: [{ type: 'text', text: JSON.stringify({ ok, exit_code: outcome.code, log: summarizeLog(log), ...logFileField }) }], isError: !ok };
  }

  return async function handle(name, args = {}) {
    if (!ALLOWED.has(name)) return toolError(`This session only exposes ${[...ALLOWED].join(', ')}.`);
    if (resolveSkydiveReverseCapability(env) !== true) {
      return toolError('Skyreverse computer control is not enabled for this session (supported native binary + CC_SKYREVERSE_ENABLED=1 required).');
    }
    return runScreenTask(args);
  };
}
