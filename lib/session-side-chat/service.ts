import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { getEngine } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { locateMetadataSessionCwd } from '@/lib/session-metadata/resolve';
import { SESSION_SIDE_CHAT } from './capabilities';
import { startClaudeSideChatRunner } from './claude-runner';
import { startCodexSideChatRunner } from './codex-runner';
import { SideChatHistory } from './history';
import { sideChatReplay } from './prompts';
import { SIDE_CHATS, sideChatKey, type SideChatHandle } from './registry';
import type {
  SessionSideChatCloseReason,
  SessionSideChatErrorCode,
  SessionSideChatEvent,
  SessionSideChatRunnerFactory,
  SessionSideChatStartInput,
  SessionSideChatTarget,
} from './types';

export const SIDE_CHAT_MESSAGE_MAX_CHARS = 20_000;
export const SIDE_CHAT_IDLE_MS = 30 * 60_000;
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,200}$/;
const MODEL = /^[A-Za-z0-9_.:/[\]-]{1,120}$/;

const STATUS: Record<SessionSideChatErrorCode, number> = {
  unsupported: 400, invalid: 400, no_history: 409, not_running: 409, busy: 409, too_long: 413, setup_required: 400, failed: 502,
};

export class SessionSideChatError extends Error {
  readonly status: number;
  constructor(readonly code: SessionSideChatErrorCode, message: string) {
    super(message);
    this.status = STATUS[code];
  }
}

/** Seams the verifier replaces; production uses the real engines. */
export interface SessionSideChatDeps {
  readonly createRunner?: SessionSideChatRunnerFactory;
  readonly resolveCwd?: (provider: EngineKind, slug: string, sessionId: string) => string | null;
  readonly hasHistory?: (provider: EngineKind, slug: string, sessionId: string) => boolean;
  readonly idleMs?: number;
}

const defaultCreateRunner: SessionSideChatRunnerFactory = (input) => {
  switch (SESSION_SIDE_CHAT[input.provider]) {
    case 'claude-fork': return startClaudeSideChatRunner(input);
    // A Codex fork inherits the parent thread's model and effort. Never pass
    // the composer's pick: a ChatGPT Web model would need the GPT x Codex route.
    case 'codex-fork': return startCodexSideChatRunner({ ...input, model: undefined, effort: undefined, provider: input.provider as 'codex' | 'meta' });
    default: throw new SessionSideChatError('unsupported', 'Side chats are not available for this provider.');
  }
};

function defaultResolveCwd(provider: EngineKind, slug: string, sessionId: string): string | null {
  return locateMetadataSessionCwd(provider, slug, sessionId).cwd;
}

function defaultHasHistory(provider: EngineKind, slug: string, sessionId: string): boolean {
  const filePath = getEngine(provider).getSessionFilePath?.(slug, sessionId);
  try {
    return !!filePath && fs.statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

/** Starts (or restarts) the session's one side chat. */
export async function startSideChat(input: SessionSideChatStartInput, deps: SessionSideChatDeps = {}): Promise<{ sideChatId: string }> {
  if (!SESSION_SIDE_CHAT[input.provider]) {
    throw new SessionSideChatError('unsupported', 'Side chats are not available for this provider.');
  }
  if (!SESSION_ID.test(input.sessionId) || input.sessionId.startsWith('import:')) {
    throw new SessionSideChatError('unsupported', 'Side chats are not available for this session.');
  }
  if ((input.model && !MODEL.test(input.model)) || (input.effort && !MODEL.test(input.effort))) {
    throw new SessionSideChatError('invalid', 'Invalid model or effort.');
  }
  if (!(deps.hasHistory || defaultHasHistory)(input.provider, input.slug, input.sessionId)) {
    throw new SessionSideChatError('no_history', 'Send a message in the main chat first so there is a conversation to branch from.');
  }
  const cwd = (deps.resolveCwd || defaultResolveCwd)(input.provider, input.slug, input.sessionId);
  if (!cwd) throw new SessionSideChatError('invalid', 'The session\'s working folder was not found.');

  const key = sideChatKey(input.provider, input.sessionId);
  const previous = SIDE_CHATS.get(key);
  if (previous) closeHandle(previous, 'replaced');

  const handle: SideChatHandle = {
    id: randomUUID(),
    provider: input.provider,
    sessionId: input.sessionId,
    cwd,
    model: input.model || undefined,
    effort: input.effort || undefined,
    history: new SideChatHistory(),
    runner: null,
    busy: false,
    closed: false,
    settingsChanged: false,
  };
  SIDE_CHATS.set(key, handle);
  try {
    handle.runner = await (deps.createRunner || defaultCreateRunner)(runnerInput(handle));
  } catch (error) {
    if (SIDE_CHATS.get(key) === handle) SIDE_CHATS.delete(key);
    handle.closed = true;
    throw asSideChatError(error);
  }
  if (handle.closed) {
    // Replaced or stopped while the fork was starting.
    handle.runner.close();
    throw new SessionSideChatError('not_running', 'The side chat was closed while starting.');
  }
  touch(handle, deps);
  logSideChat('started', handle);
  return { sideChatId: handle.id };
}

/**
 * Runs one side chat message to its end, emitting events. A disconnected
 * caller does not stop the turn: its reply still lands in the side chat's
 * history.
 */
export async function sendSideChatMessage(
  target: SessionSideChatTarget & { readonly text: string },
  emit: (event: SessionSideChatEvent) => void,
  deps: SessionSideChatDeps = {},
): Promise<void> {
  const handle = requireHandle(target);
  const text = typeof target.text === 'string' ? target.text.trim() : '';
  if (!text) throw new SessionSideChatError('invalid', 'Type a message first.');
  if (text.length > SIDE_CHAT_MESSAGE_MAX_CHARS) {
    throw new SessionSideChatError('too_long', `Side chat messages are limited to ${SIDE_CHAT_MESSAGE_MAX_CHARS.toLocaleString('en-US')} characters.`);
  }
  if (handle.busy) throw new SessionSideChatError('busy', 'Wait for the side chat to finish its reply.');
  handle.busy = true;
  if (handle.idleTimer) clearTimeout(handle.idleTimer);
  try {
    if (handle.settingsChanged || !handle.runner?.isAlive()) {
      handle.settingsChanged = false;
      handle.runner?.close();
      handle.runner = null;
      const replay = sideChatReplay(handle.history.snapshot());
      try {
        handle.runner = await (deps.createRunner || defaultCreateRunner)({ ...runnerInput(handle), replay });
      } catch (error) {
        const failure = asSideChatError(error);
        emit({ type: 'error', message: failure.message, code: failure.code });
        emit({ type: 'turn_end', error: failure.message });
        return;
      }
      if (handle.closed) {
        handle.runner.close();
        return;
      }
      logSideChat('respawned', handle);
    }
    handle.history.addUser(text);
    const outcome = await handle.runner.sendTurn(text, emit);
    if (outcome.text.trim()) {
      handle.history.addAssistant(outcome.text);
      emit({ type: 'assistant', text: outcome.text });
    }
    emit({ type: 'turn_end', ...(outcome.interrupted ? { interrupted: true } : {}), ...(outcome.error ? { error: outcome.error } : {}) });
    if (outcome.guardBreach) {
      logSideChat('guard_breach', handle);
      closeHandle(handle, 'guard_breach');
      emit({ type: 'closed', reason: 'guard_breach' });
      return;
    }
    if (outcome.respawn && handle.runner) {
      handle.runner.close();
      handle.runner = null;
    }
  } finally {
    handle.busy = false;
    if (!handle.closed) touch(handle, deps);
  }
}

/**
 * Follows the parent's model and effort. Claude bakes them into the fork's
 * process, so the next message respawns it and replays the side chat. Codex
 * forks inherit the parent thread's settings and ignore this.
 */
export function updateSideChatSettings(target: SessionSideChatTarget & { readonly model?: string; readonly effort?: string }): void {
  const handle = requireHandle(target);
  if ((target.model && !MODEL.test(target.model)) || (target.effort && !MODEL.test(target.effort))) {
    throw new SessionSideChatError('invalid', 'Invalid model or effort.');
  }
  if (SESSION_SIDE_CHAT[handle.provider] !== 'claude-fork') return;
  const model = target.model || undefined;
  const effort = target.effort || undefined;
  if (model === handle.model && effort === handle.effort) return;
  handle.model = model;
  handle.effort = effort;
  handle.settingsChanged = true;
}

export async function interruptSideChat(target: SessionSideChatTarget): Promise<void> {
  const handle = requireHandle(target);
  await handle.runner?.interrupt();
}

export function stopSideChat(target: SessionSideChatTarget): void {
  const handle = SIDE_CHATS.get(sideChatKey(target.provider, target.sessionId));
  // Stopping an already closed side chat is a no-op, not an error.
  if (handle && handle.id === target.sideChatId) closeHandle(handle, 'stopped');
}

/** Called when the parent session is deleted or archived. */
export function stopSideChatsForSession(provider: EngineKind, sessionId: string): void {
  const handle = SIDE_CHATS.get(sideChatKey(provider, sessionId));
  if (handle) closeHandle(handle, 'parent_deleted');
}

export function stopAllSideChats(reason: SessionSideChatCloseReason = 'shutdown'): void {
  for (const handle of [...SIDE_CHATS.values()]) closeHandle(handle, reason);
}

/** The session's running side chat, whoever started it (panel or agent). */
export function currentSideChat(provider: EngineKind, sessionId: string): { sideChatId: string; busy: boolean } | null {
  const handle = SIDE_CHATS.get(sideChatKey(provider, sessionId));
  return handle && !handle.closed ? { sideChatId: handle.id, busy: handle.busy } : null;
}

export function sideChatStatus(target: SessionSideChatTarget): { running: boolean; busy: boolean } {
  const handle = SIDE_CHATS.get(sideChatKey(target.provider, target.sessionId));
  const running = !!handle && handle.id === target.sideChatId && !handle.closed;
  return { running, busy: running && handle!.busy };
}

function requireHandle(target: SessionSideChatTarget): SideChatHandle {
  const handle = SIDE_CHATS.get(sideChatKey(target.provider, target.sessionId));
  if (!handle || handle.closed || handle.id !== target.sideChatId) {
    throw new SessionSideChatError('not_running', 'This side chat has ended. Reopen the panel to start a new one.');
  }
  return handle;
}

function runnerInput(handle: SideChatHandle) {
  return { provider: handle.provider, sessionId: handle.sessionId, cwd: handle.cwd, model: handle.model, effort: handle.effort };
}

function touch(handle: SideChatHandle, deps: SessionSideChatDeps): void {
  if (handle.idleTimer) clearTimeout(handle.idleTimer);
  handle.idleTimer = setTimeout(() => {
    if (handle.busy) return touch(handle, deps);
    closeHandle(handle, 'idle');
  }, deps.idleMs ?? SIDE_CHAT_IDLE_MS);
  handle.idleTimer.unref?.();
}

function closeHandle(handle: SideChatHandle, reason: SessionSideChatCloseReason): void {
  if (handle.closed) return;
  handle.closed = true;
  if (handle.idleTimer) clearTimeout(handle.idleTimer);
  handle.runner?.close();
  handle.runner = null;
  const key = sideChatKey(handle.provider, handle.sessionId);
  if (SIDE_CHATS.get(key) === handle) SIDE_CHATS.delete(key);
  logSideChat('closed', handle, { reason });
}

function asSideChatError(error: unknown): SessionSideChatError {
  if (error instanceof SessionSideChatError) return error;
  const message = error instanceof Error ? error.message : 'Could not start the side chat.';
  const code = (error as { code?: unknown })?.code;
  const status = (error as { status?: unknown })?.status;
  if (code === 'unsupported') return new SessionSideChatError('unsupported', message);
  // Login or setup the provider asked for (Claude sign-in, Meta key) is not a server failure.
  if (status === 400 || status === 401 || status === 403) return new SessionSideChatError('setup_required', message);
  return new SessionSideChatError('failed', message);
}

/** Local structured log only; message text never leaves the process. */
function logSideChat(event: string, handle: SideChatHandle, extra: Record<string, unknown> = {}): void {
  console.info('[session-side-chat]', JSON.stringify({ event, provider: handle.provider, sessionId: handle.sessionId, sideChatId: handle.id, ...extra }));
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionSideChatExitHook: boolean | undefined;
}

if (!globalThis.__cortexSessionSideChatExitHook) {
  globalThis.__cortexSessionSideChatExitHook = true;
  process.once('exit', () => stopAllSideChats('shutdown'));
}
