import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import type { TelegramRef } from './contacts';

/**
 * Asks the running Telegram worker who is behind a phone number, @username or
 * id, without messaging or adding them. The worker answers on its IPC channel
 * with a `messenger-resolve-result`. A worker from before this request existed
 * never answers, so the request settles on a short timeout and the caller
 * falls back to preparing the contact by what the owner typed.
 */

export type ResolveResult =
  | { ok: true; userId: string; username?: string }
  | { ok: false; code: string; error: string };

interface Pending {
  child: ChildProcess;
  settle: (result: ResolveResult) => void;
}

declare global {
  // eslint-disable-next-line no-var
  var __messengerResolvePending: Map<string, Pending> | undefined;
}
const pendingResolves = () => (global.__messengerResolvePending ??= new Map());

const ANSWER_TIMEOUT_MS = 10_000;

export function requestTelegramResolve(child: ChildProcess, ref: TelegramRef): Promise<ResolveResult> {
  return new Promise((resolve) => {
    const requestId = randomUUID();
    const pending = pendingResolves();
    let done = false;
    const settle = (result: ResolveResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      pending.delete(requestId);
      resolve(result);
    };
    const onExit = () => settle({ ok: false, code: 'worker_stopped', error: 'Telegram stopped before answering.' });
    const timer = setTimeout(() => settle({ ok: false, code: 'worker_timeout', error: 'Telegram did not answer in time.' }), ANSWER_TIMEOUT_MS);
    pending.set(requestId, { child, settle });
    child.once('exit', onExit);
    try {
      child.send({ type: 'cortex-resolve', requestId, ref }, (error) => {
        if (error) settle({ ok: false, code: 'worker_unreachable', error: 'Could not reach the Telegram worker.' });
      });
    } catch {
      settle({ ok: false, code: 'worker_unreachable', error: 'Could not reach the Telegram worker.' });
    }
  });
}

/** Called for every IPC message from the worker; returns true when it was a resolve result. */
export function handleMessengerResolveResult(child: ChildProcess, message: unknown): boolean {
  if (!message || typeof message !== 'object') return false;
  const data = message as Record<string, unknown>;
  if (data.type !== 'messenger-resolve-result' || typeof data.requestId !== 'string') return false;
  const pending = pendingResolves().get(data.requestId);
  if (!pending || pending.child !== child) return true;
  if (data.ok === true && typeof data.userId === 'string' && /^[0-9]{1,20}$/.test(data.userId)) {
    const username = typeof data.username === 'string' && /^[a-z][a-z0-9_]{3,31}$/.test(data.username) ? data.username : undefined;
    pending.settle({ ok: true, userId: data.userId, ...(username ? { username } : {}) });
  } else {
    pending.settle({
      ok: false,
      code: typeof data.code === 'string' ? data.code.slice(0, 40) : 'not_found',
      error: typeof data.error === 'string' && data.error.trim() ? data.error.trim().slice(0, 300) : 'Telegram did not reveal who this is.',
    });
  }
  return true;
}
