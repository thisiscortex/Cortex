/**
 * Claude CLI processes kept alive between a session's turns, so the next message
 * skips the spawn, MCP startup and resume (`--input-format stream-json`).
 *
 * Off unless CORTEX_CLAUDE_HELD_SESSIONS=1. A process is held only while idle:
 * a turn takes it out of the registry and puts it back when it ends normally
 * or the CLI confirms an interrupt (Stop, steering). A failure, a forced stop or
 * quit never holds. A holder ends after the inactive TTL, on
 * eviction, on exit, when its spawn inputs change, when the session's transcript
 * changes under it (another writer: its in-memory history is stale), or when the
 * CLI starts working on its own while no Cortex turn is running.
 *
 * Whatever else needs a session's transcript releases the holder first: compact,
 * rewind, delete, chat lock, Remote Control, one-shot turns on the session, a login
 * and a CLI update. A held CLI registers in `~/.claude/sessions` like any other, so
 * `findClaudeSessionOwner` reports it until then. Closing it appends to the transcript.
 */
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { terminateProcessGroup } from '@/lib/sidecar-process';

export interface ClaudeProcessSpawn {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export interface ClaudeTurnFailureDetail {
  stderr: string;
  message: string;
  authFailure: boolean;
  exitCode: number | null;
}

export interface ClaudeTurnRun {
  prompt: string;
  signal?: AbortSignal;
  onEvent: (event: any) => void;
  /** The provider's error text and whether an event means the login is gone. */
  describeEvent: (event: any) => { message?: string; authFailure?: boolean };
  toError: (detail: ClaudeTurnFailureDetail) => Error;
  toInterruptError: (signal: AbortSignal | undefined) => Error;
}

/** The process was already gone before the prompt was written, so sending again is safe. */
export class ClaudeProcessGoneError extends Error {}

const MAX_STDERR_CHARS = 16 * 1024;
const KILL_ESCALATION_MS = 2_000;
const FORCE_CLOSE_AFTER_MS = 5_000;
/** The CLI starts a follow-up right after a turn when a background task finished during it. */
const FOLLOW_UP_GRACE_MS = 1_000;
const CONTROL_RESPONSE_TIMEOUT_MS = 5_000;

/** One CLI process that takes user messages on stdin and runs one turn at a time. */
export class ClaudeTurnProcess {
  private readonly proc: ChildProcess;
  private readonly exited: Promise<void>;
  private buffer = '';
  private stderr = '';
  private alive = true;
  private exitCode: number | null = null;
  private lineHandler: ((event: any) => void) | null = null;
  private exitHandler: (() => void) | null = null;
  private idleActivityHandler: (() => void) | null = null;
  /** Sees each event the CLI sends while no turn runs (e.g. `prompt_suggestion`). */
  idleEventListener: ((event: any) => void) | null = null;
  private readonly pendingControl = new Map<string, (succeeded: boolean) => void>();
  /** The session the current or last turn ran on, from the CLI's own events. */
  sessionId: string | undefined;
  /** The last turn was stopped by the CLI's own interrupt, so the process is still sound. */
  interruptedCleanly = false;

  constructor(spawnInput: ClaudeProcessSpawn) {
    // Detached like a one-shot turn: a stop signals the CLI and its MCP and shell children.
    this.proc = spawn(spawnInput.command, spawnInput.args, {
      cwd: spawnInput.cwd,
      env: spawnInput.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    // A CLI that exits before draining stdin raises EPIPE here; the exit path reports it.
    this.proc.stdin!.on('error', () => {});
    this.proc.stdout!.on('data', (chunk: Buffer) => {
      this.buffer += chunk;
      this.drain();
    });
    this.proc.stderr!.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk).slice(-MAX_STDERR_CHARS);
    });
    this.exited = new Promise((resolve) => {
      const onGone = (code: number | null) => {
        if (!this.alive) return;
        this.drain(true);
        this.alive = false;
        this.exitCode = code;
        for (const settle of this.pendingControl.values()) settle(false);
        this.exitHandler?.();
        resolve();
      };
      this.proc.once('close', onGone);
      this.proc.once('error', () => onGone(null));
    });
  }

  get pid(): number | undefined {
    return this.proc.pid;
  }

  isAlive(): boolean {
    return this.alive;
  }

  whenExited(): Promise<void> {
    return this.exited;
  }

  /** Called once if the CLI starts model work while no turn is running. */
  onIdleActivity(handler: (() => void) | null): void {
    this.idleActivityHandler = handler;
  }

  private drain(flush = false): void {
    let index: number;
    while ((index = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      this.dispatch(line);
    }
    if (flush && this.buffer.trim()) {
      this.dispatch(this.buffer);
      this.buffer = '';
    }
  }

  private dispatch(line: string): void {
    if (!line.trim()) return;
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event?.type === 'control_response') {
      const requestId = event.response?.request_id;
      this.pendingControl.get(requestId)?.(event.response?.subtype === 'success');
      return;
    }
    if (this.lineHandler) {
      this.lineHandler(event);
      return;
    }
    try {
      this.idleEventListener?.(event);
    } catch {
      // An observer never ends a held process.
    }
    const startsWork = event?.type === 'assistant' || event?.type === 'stream_event'
      || (event?.type === 'system' && event.subtype === 'init');
    if (startsWork) this.idleActivityHandler?.();
  }

  /** Sends a control request on stdin; false if the CLI refused it, went silent or exited. */
  private control(request: Record<string, unknown>): Promise<boolean> {
    if (!this.alive) return Promise.resolve(false);
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const settle = (succeeded: boolean) => {
        clearTimeout(timer);
        this.pendingControl.delete(requestId);
        resolve(succeeded);
      };
      const timer = setTimeout(() => settle(false), CONTROL_RESPONSE_TIMEOUT_MS);
      timer.unref?.();
      this.pendingControl.set(requestId, settle);
      this.proc.stdin!.write(`${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`);
    });
  }

  /** Stops one background task through the CLI, which records how it ended. */
  stopTask(taskId: string): Promise<boolean> {
    return this.control({ subtype: 'stop_task', task_id: taskId });
  }

  /** Runs one turn: resolves at its `result`, once no background task is left to report. */
  runTurn(run: ClaudeTurnRun): Promise<void> {
    if (!this.alive) return Promise.reject(new ClaudeProcessGoneError('The Claude process has exited.'));
    return new Promise<void>((resolve, reject) => {
      this.stderr = '';
      this.interruptedCleanly = false;
      let settled = false;
      let started = false;
      let sawResult = false;
      let interrupted = false;
      let forced = false;
      // A resumed CLI may first run turns queued in the transcript (a stopped
      // background task's notification); their results are not this turn's.
      const promptId = randomUUID();
      let promptStarted = false;
      let backgroundTasks = 0;
      let hadBackgroundTasks = false;
      let errorMessage = '';
      let authFailure = false;
      let followUpTimer: NodeJS.Timeout | undefined;
      let killTimer: NodeJS.Timeout | undefined;

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        running.delete(this);
        if (followUpTimer) clearTimeout(followUpTimer);
        if (killTimer) clearTimeout(killTimer);
        run.signal?.removeEventListener('abort', onAbort);
        this.lineHandler = null;
        this.exitHandler = null;
        if (error) reject(error);
        else resolve();
      };
      const failure = () => run.toError({ stderr: this.stderr.trim(), message: errorMessage, authFailure, exitCode: this.exitCode });
      const forceStop = () => {
        forced = true;
        terminateProcessGroup(this.pid, 'SIGTERM');
        if (killTimer) clearTimeout(killTimer);
        killTimer = setTimeout(() => terminateProcessGroup(this.pid, 'SIGKILL'), KILL_ESCALATION_MS);
        killTimer.unref?.();
      };
      const finishInterrupted = () => {
        this.interruptedCleanly = true;
        finish(run.toInterruptError(run.signal));
      };
      const onAbort = () => {
        interrupted = true;
        // An interrupt leaves background tasks running, and a stop ends them.
        if (backgroundTasks > 0) {
          forceStop();
          return;
        }
        // The model has finished; only the follow-up wait was left.
        if (sawResult) {
          finishInterrupted();
          return;
        }
        void this.control({ subtype: 'interrupt' });
        killTimer = setTimeout(forceStop, timing().interruptDeadlineMs);
        killTimer.unref?.();
      };

      const armFollowUp = () => {
        followUpTimer = setTimeout(() => finish(), FOLLOW_UP_GRACE_MS);
        followUpTimer.unref?.();
      };

      this.lineHandler = (event) => {
        const described = run.describeEvent(event);
        if (described.message) errorMessage = described.message;
        if (described.authFailure) authFailure = true;
        try {
          run.onEvent(event);
        } catch {
          // Matches a one-shot turn: one bad event never ends the turn.
        }
        if (typeof event?.session_id === 'string' && event.session_id) this.sessionId = event.session_id;
        if (event?.type === 'user' && event.isReplay === true && event.uuid === promptId) promptStarted = true;
        if (event?.type === 'system' && event.subtype === 'init') {
          started = true;
          if (followUpTimer) clearTimeout(followUpTimer);
          followUpTimer = undefined;
          sawResult = false;
        }
        if (event?.type === 'system' && event.subtype === 'background_tasks_changed' && Array.isArray(event.tasks)) {
          backgroundTasks = event.tasks.length;
          if (backgroundTasks > 0) hadBackgroundTasks = true;
          // A stopped task gets no follow-up from the CLI, so the wait must end by itself.
          else if (sawResult && !followUpTimer) armFollowUp();
        }
        if (event?.type === 'result' && !promptStarted && !interrupted) return;
        if (event?.type === 'result') {
          sawResult = true;
          if (interrupted && !forced) {
            if (backgroundTasks === 0) finishInterrupted();
            return;
          }
          if (event.is_error === true) {
            finish(failure());
            return;
          }
          if (backgroundTasks > 0) return;
          if (!hadBackgroundTasks) {
            finish();
            return;
          }
          armFollowUp();
        }
      };
      this.exitHandler = () => {
        if (interrupted) finish(run.toInterruptError(run.signal));
        else if (sawResult) finish();
        else if (!started || this.exitCode !== 0) {
          // Whether the CLI took the prompt is unknown, so it is not sent again.
          errorMessage ||= 'Claude exited before it answered.';
          finish(failure());
        } else finish();
      };

      if (run.signal?.aborted) {
        // Nothing was sent, so the process is untouched.
        finishInterrupted();
        return;
      }
      run.signal?.addEventListener('abort', onAbort, { once: true });
      running.add(this);
      this.proc.stdin!.write(`${JSON.stringify({
        type: 'user',
        uuid: promptId,
        session_id: '',
        message: { role: 'user', content: [{ type: 'text', text: run.prompt }] },
        parent_tool_use_id: null,
      })}\n`);
    });
  }

  /**
   * Ends the process by closing stdin, which also lets a login refresh or a running
   * task finish. Signals follow only after `forceAfterMs`.
   */
  async close(forceAfterMs = FORCE_CLOSE_AFTER_MS): Promise<void> {
    if (!this.alive) return;
    this.proc.stdin!.end();
    const timers: NodeJS.Timeout[] = [
      setTimeout(() => terminateProcessGroup(this.pid, 'SIGTERM'), forceAfterMs),
      setTimeout(() => terminateProcessGroup(this.pid, 'SIGKILL'), forceAfterMs + KILL_ESCALATION_MS),
    ];
    await this.exited;
    timers.forEach(clearTimeout);
    // MCP or shell children that outlived the CLI still share its group.
    terminateProcessGroup(this.pid, 'SIGTERM');
  }

  killSync(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.alive) terminateProcessGroup(this.pid, signal);
  }
}

interface Holder {
  sessionId: string;
  process: ClaudeTurnProcess;
  key: string;
  transcript: string | null;
  lastActivityAt: number;
  ttlTimer?: NodeJS.Timeout;
  settleTimer?: NodeJS.Timeout;
}

export interface HeldClaudeTiming {
  inactiveTtlMs: number;
  maxHeld: number;
  /** Writes right after a turn are the CLI's own; the transcript baseline is read after them. */
  transcriptSettleMs: number;
  /** A CLI working on its own gets this long to finish before it is stopped. */
  idleActivityCloseMs: number;
  /** How long an interrupt may take before the process is stopped by signal. */
  interruptDeadlineMs: number;
}

declare global {
  // Next bundles this module per route; one process-wide registry.
  // eslint-disable-next-line no-var
  var __cortexClaudeHeldSessions: Map<string, Holder> | undefined;
  // eslint-disable-next-line no-var
  var __cortexClaudeClosingSessions: Map<string, Promise<void>> | undefined;
  // eslint-disable-next-line no-var
  var __cortexClaudeRunningProcesses: Set<ClaudeTurnProcess> | undefined;
  // eslint-disable-next-line no-var
  var __cortexClaudeHeldTiming: HeldClaudeTiming | undefined;
  // eslint-disable-next-line no-var
  var __cortexClaudeHeldExitHook: boolean | undefined;
}

// A held session costs about 1.9 GB (the CLI plus its MCP children), so fewer
// than Codex's four, and for less time.
const DEFAULT_TIMING: HeldClaudeTiming = {
  inactiveTtlMs: 30 * 60_000,
  maxHeld: 2,
  transcriptSettleMs: 1_500,
  idleActivityCloseMs: 30_000,
  interruptDeadlineMs: 3_000,
};

const held: Map<string, Holder> = globalThis.__cortexClaudeHeldSessions ??= new Map();
const closing: Map<string, Promise<void>> = globalThis.__cortexClaudeClosingSessions ??= new Map();
const running: Set<ClaudeTurnProcess> = globalThis.__cortexClaudeRunningProcesses ??= new Set();

function timing(): HeldClaudeTiming {
  return globalThis.__cortexClaudeHeldTiming ?? DEFAULT_TIMING;
}

/** Verifiers shorten the timers; undefined restores the defaults. */
export function configureHeldClaudeTiming(next: Partial<HeldClaudeTiming> | undefined): void {
  globalThis.__cortexClaudeHeldTiming = next ? { ...DEFAULT_TIMING, ...next } : undefined;
}

export function claudeHeldSessionsEnabled(): boolean {
  return process.env.CORTEX_CLAUDE_HELD_SESSIONS === '1';
}

export function heldClaudeSessionIds(): string[] {
  return [...held.keys()];
}

function forget(holder: Holder): void {
  if (holder.ttlTimer) clearTimeout(holder.ttlTimer);
  if (holder.settleTimer) clearTimeout(holder.settleTimer);
  holder.process.onIdleActivity(null);
  if (held.get(holder.sessionId) === holder) held.delete(holder.sessionId);
}

/**
 * Stops a background task of a turn running on a stream-json process: true or
 * false for what the CLI answered, null when no such process runs the session.
 */
export async function stopRunningClaudeTask(sessionId: string, taskId: string): Promise<boolean | null> {
  for (const process of running) {
    if (process.sessionId === sessionId) return process.stopTask(taskId);
  }
  return null;
}

/** Ends a holder; its session's next turn waits for the exit so two CLIs never share a transcript. */
function endHolder(holder: Holder, reason: string, forceAfterMs?: number): Promise<void> {
  forget(holder);
  console.info('[claude-held-session] released', JSON.stringify({ sessionId: holder.sessionId, reason }));
  const done = holder.process.close(forceAfterMs).catch(() => {}).finally(() => {
    if (closing.get(holder.sessionId) === done) closing.delete(holder.sessionId);
  });
  closing.set(holder.sessionId, done);
  return done;
}

function armTtl(holder: Holder): void {
  holder.ttlTimer = setTimeout(() => void endHolder(holder, 'inactive'), timing().inactiveTtlMs);
  holder.ttlTimer.unref?.();
}

/**
 * The session's held process when the next turn can use it, else null. A holder
 * that cannot serve this turn has fully exited by the time this resolves.
 */
export async function takeHeldClaudeProcess(sessionId: string, key: string, transcript: string | null): Promise<ClaudeTurnProcess | null> {
  await closing.get(sessionId);
  const holder = held.get(sessionId);
  if (!holder) return null;
  if (!holder.process.isAlive()) {
    forget(holder);
    return null;
  }
  const reason = holder.key !== key ? 'spawn_inputs_changed' : holder.transcript !== transcript ? 'transcript_changed' : null;
  if (reason) {
    await endHolder(holder, reason);
    return null;
  }
  forget(holder);
  return holder.process;
}

/** Keeps a process for the session's next turn, evicting the least recently active. */
export function holdClaudeProcess(sessionId: string, key: string, cli: ClaudeTurnProcess, readTranscript: () => string | null): void {
  const previous = held.get(sessionId);
  if (previous && previous.process !== cli) void endHolder(previous, 'replaced');
  if (!cli.isAlive()) return;
  const holder: Holder = { sessionId, process: cli, key, transcript: readTranscript(), lastActivityAt: Date.now() };
  held.set(sessionId, holder);
  armTtl(holder);
  holder.settleTimer = setTimeout(() => {
    holder.transcript = readTranscript();
  }, timing().transcriptSettleMs);
  holder.settleTimer.unref?.();
  cli.onIdleActivity(() => void endHolder(holder, 'idle_activity', timing().idleActivityCloseMs));
  cli.whenExited().then(() => forget(holder)).catch(() => {});
  const overflow = [...held.values()].sort((a, b) => a.lastActivityAt - b.lastActivityAt);
  while (overflow.length > timing().maxHeld) void endHolder(overflow.shift()!, 'evicted');
}

/**
 * For a caller about to delete the transcript: closing normally would write it
 * back, so the idle process is killed. No turn or login refresh runs in it.
 */
export function discardHeldClaudeSessionSync(sessionId: string): void {
  const holder = held.get(sessionId);
  if (!holder) return;
  forget(holder);
  holder.process.killSync('SIGKILL');
}

/** Ends a session's held process before something else writes its transcript. */
export async function releaseHeldClaudeSession(sessionId: string, reason = 'released'): Promise<void> {
  const holder = held.get(sessionId);
  if (holder) await endHolder(holder, reason);
  await closing.get(sessionId);
}

export async function releaseAllHeldClaudeSessions(reason = 'released'): Promise<void> {
  await Promise.all([...held.values()].map((holder) => endHolder(holder, reason)));
  await Promise.all(closing.values());
}

if (!globalThis.__cortexClaudeHeldExitHook) {
  globalThis.__cortexClaudeHeldExitHook = true;
  process.once('exit', () => {
    for (const holder of held.values()) holder.process.killSync();
  });
}
