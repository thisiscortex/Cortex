import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import type { TelegramRef } from './contacts';

/**
 * Asks a messenger worker to send one message to someone who has not written
 * first. The worker answers on the same IPC channel with a
 * `messenger-send-result`. Both managers route that message here, so a request
 * is matched by id and a worker that exits or never answers (an add-on from
 * before sending existed) settles the request instead of leaving it hanging.
 */

export type SendRecipient = { kind: 'phone'; value: string } | TelegramRef;

export type MessengerSendResult =
  | { ok: true; contactId?: string }
  | { ok: false; code: string; error: string };

interface Pending {
  child: ChildProcess;
  settle: (result: MessengerSendResult) => void;
}

declare global {
  // eslint-disable-next-line no-var
  var __messengerSendPending: Map<string, Pending> | undefined;
}
const pendingSends = () => (global.__messengerSendPending ??= new Map());

const ANSWER_TIMEOUT_MS = 25_000;

export function requestMessengerSend(
  child: ChildProcess,
  platform: 'WhatsApp' | 'Telegram',
  recipient: SendRecipient,
  text: string,
): Promise<MessengerSendResult> {
  return new Promise((resolve) => {
    const requestId = randomUUID();
    const pending = pendingSends();
    let done = false;
    const settle = (result: MessengerSendResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      pending.delete(requestId);
      resolve(result);
    };
    const onExit = () => settle({ ok: false, code: 'worker_stopped', error: `${platform} stopped before the message was sent.` });
    const timer = setTimeout(() => settle({
      ok: false,
      code: 'worker_timeout',
      error: `${platform} did not answer in time. If this keeps happening the ${platform} add-on may be too old to send messages: update it from the App Store.`,
    }), ANSWER_TIMEOUT_MS);
    pending.set(requestId, { child, settle });
    child.once('exit', onExit);
    try {
      child.send({ type: 'cortex-send', requestId, recipient, text }, (error) => {
        if (error) settle({ ok: false, code: 'worker_unreachable', error: `Could not reach the ${platform} worker.` });
      });
    } catch {
      settle({ ok: false, code: 'worker_unreachable', error: `Could not reach the ${platform} worker.` });
    }
  });
}

/** Called for every IPC message from a worker; returns true when it was a send result. */
export function handleMessengerSendResult(child: ChildProcess, message: unknown): boolean {
  if (!message || typeof message !== 'object') return false;
  const data = message as Record<string, unknown>;
  if (data.type !== 'messenger-send-result' || typeof data.requestId !== 'string') return false;
  const pending = pendingSends().get(data.requestId);
  if (!pending || pending.child !== child) return true;
  if (data.ok === true) {
    pending.settle({ ok: true, ...(typeof data.contactId === 'string' ? { contactId: data.contactId.slice(0, 128) } : {}) });
  } else {
    pending.settle({
      ok: false,
      code: typeof data.code === 'string' ? data.code.slice(0, 40) : 'send_failed',
      error: typeof data.error === 'string' && data.error.trim() ? data.error.trim().slice(0, 300) : 'The message was not sent.',
    });
  }
  return true;
}
