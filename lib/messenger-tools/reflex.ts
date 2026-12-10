import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from '@/lib/paths';
import { findResumeEventsById } from '@/lib/subscriber-manager';
import {
  buildResumeWebhookDetails,
  DEFAULT_REFLEX_TEST_MESSAGE,
  RESUME_WEBHOOK_SECRET,
  RESUME_WEBHOOK_URL,
} from '@/lib/reflex-webhook';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { runNewSession } from '@/lib/reflex-workspace/new-session';
import { approve, internal, type MessengerAuthority } from './host';

/**
 * Cortex Reflex setup helpers for agents: the webhook details a user would copy
 * from the sidebar, a real end-to-end test through the hosted webhook, and a
 * new session to aim that test at. The webhook secret is the client-shipped
 * integration constant (lib/reflex-webhook.ts), never a per-user credential.
 */

const SESSION_PROMPT = 'Reply with the single word ready.';
const SESSION_WAIT_MS = 100_000;
const MAX_OPERATIONS = 16;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface SessionOperation {
  id: string;
  owner: string;
  provider: string;
  state: 'running' | 'succeeded' | 'failed';
  createdAt: string;
  sessionId?: string;
  slug?: string;
  error?: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexReflexSessionOps: Map<string, SessionOperation> | undefined;
}
const operations = () => (global.__cortexReflexSessionOps ??= new Map());

const publicOperation = (op: SessionOperation) => ({
  operationId: op.id, provider: op.provider, state: op.state, createdAt: op.createdAt,
  ...(op.sessionId ? { sessionId: op.sessionId } : {}),
  ...(op.slug ? { slug: op.slug } : {}),
  ...(op.error ? { error: op.error } : {}),
});

async function resolveEmail(authority: MessengerAuthority, provider: string): Promise<string> {
  const value = await internal(authority, '/api/subscriber', { method: 'POST', body: { action: 'resolve-email', provider } }, 30_000);
  if (typeof value.email !== 'string' || !value.email) {
    throw new MessengerToolError('account_email_unavailable', `Could not read the signed-in ${provider} account email. Ask the user to sign in to ${provider} first.`, 409);
  }
  return value.email;
}

/** What the user's "copy curl" modal shows, for one provider and (optionally) one session. */
export async function reflexWebhook(authority: MessengerAuthority, args: MessengerToolArguments) {
  const provider = String(args.provider);
  const email = await resolveEmail(authority, provider);
  const details = buildResumeWebhookDetails(email, provider, typeof args.sessionId === 'string' ? args.sessionId : null, {
    message: typeof args.message === 'string' ? args.message : undefined,
    eventId: `manual-${randomUUID().slice(0, 8)}`,
  });
  return {
    ...details,
    nextStep: args.sessionId
      ? 'Send it yourself with the curl, or let Cortex send it and follow the result with cortex_reflex_test.'
      : 'session_id is a placeholder: pick a real local session (conversation_list) or create one with cortex_reflex_session_create.',
  };
}

/** Sends one real trigger through the hosted webhook and returns the event id to follow. */
export async function reflexTest(authority: MessengerAuthority, args: MessengerToolArguments) {
  const provider = String(args.provider);
  const sessionId = String(args.sessionId);
  const message = typeof args.message === 'string' && args.message.trim() ? args.message : DEFAULT_REFLEX_TEST_MESSAGE;

  const subscriber = await internal(authority, '/api/subscriber');
  if (!subscriber.running || subscriber.providers?.[provider] !== true) {
    throw new MessengerToolError('reflex_not_running',
      `Cortex Reflex is not running for ${provider}. Tell the user and ask whether to turn it on (cortex_reflex_set, which they approve on a card) before testing; do not turn it on unasked. Nothing was sent.`, 409);
  }
  const email = await resolveEmail(authority, provider);

  await approve(authority, 'Send a Cortex Reflex test?', 'cortex.cortex_reflex_test',
    `Cortex sends one trigger through ${new URL(RESUME_WEBHOOK_URL).host}; the Reflex worker then resumes this session and the provider answers the message (it uses a little of its quota and adds a turn to the session).`,
    `Provider: ${provider}\nSession: ${sessionId}\nAccount: ${email}\nMessage: ${message.slice(0, 300)}`);

  const eventId = `mcp-test-${randomUUID().slice(0, 8)}`;
  const details = buildResumeWebhookDetails(email, provider, sessionId, { message, eventId });
  let response: Response;
  try {
    response = await fetch(RESUME_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': RESUME_WEBHOOK_SECRET },
      body: JSON.stringify(details.payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MessengerToolError('webhook_unreachable', 'Could not reach the Cortex webhook (network error or timeout). Nothing was resumed; check the connection and retry.', 502);
  }
  if (!response.ok) {
    throw new MessengerToolError('webhook_rejected', `The Cortex webhook answered HTTP ${response.status}; the trigger was not accepted.`, 502);
  }
  return {
    sent: true, eventId, provider, sessionId, httpStatus: response.status,
    nextStep: 'Poll cortex_reflex_test_status with this eventId (waitMs up to 25000) until it reports done or failed.',
  };
}

const FAILURE_HINTS: Record<string, string> = {
  provider_disabled: 'Cortex Reflex is off for that provider: turn it on with cortex_reflex_set.',
  session_cwd_unresolved: 'The worker could not find that session for the provider. Use an exact local session id of that provider, or create one with cortex_reflex_session_create.',
  invalid_session_id: 'The session id is not valid.',
  missing_message: 'The message was empty.',
};

/** Follows one test trigger through the worker's log. */
export async function reflexTestStatus(args: MessengerToolArguments) {
  const eventId = String(args.eventId);
  const deadline = Date.now() + Number(args.waitMs ?? 0);
  for (;;) {
    const events = findResumeEventsById(eventId);
    const done = events.find((event) => event.event === 'resume_done');
    const failed = events.find((event) => event.event === 'resume_failed');
    const started = events.find((event) => event.event === 'resume_started');
    if (done || failed || Date.now() >= deadline) {
      const state = done ? 'done' : failed ? 'failed' : started ? 'running' : 'waiting';
      return {
        eventId, state,
        events: events.map((event) => ({ event: event.event, at: event.ts, provider: event.provider, sessionId: event.session_id, ...(event.reason ? { reason: event.reason } : {}), ...(event.new_session_id ? { newSessionId: event.new_session_id } : {}) })),
        nextStep: done ? 'The session was resumed and the provider answered. Open the session to read the reply.'
          : failed ? (FAILURE_HINTS[String(failed.reason)] ?? `The worker failed (${failed.reason ?? 'unknown'}). Check the Cortex Reflex worker log in Cortex.`)
            : started ? 'The worker is resuming the session; poll again.'
              : 'No worker event yet. The hosted webhook can take a few seconds; poll again, and if it stays empty check that Cortex Reflex is running (cortex_reflex_status).',
      };
    }
    await sleep(1000);
  }
}

async function runSessionJob(authority: MessengerAuthority, op: SessionOperation): Promise<void> {
  try {
    const cwd = path.join(STATE_DIR, 'reflex-test');
    fs.mkdirSync(cwd, { recursive: true });
    const result = await runNewSession({ origin: authority.origin, provider: op.provider, cwd, message: SESSION_PROMPT, timeoutMs: SESSION_WAIT_MS });
    op.sessionId = result.sessionId;
    op.slug = result.slug;
    op.state = 'succeeded';
  } catch (error) {
    op.state = 'failed';
    op.error = (error instanceof Error ? error.message : String(error)).slice(0, 300);
  }
}

/** Starts a short real turn in a dedicated folder so a Reflex test has a session to resume. */
export async function reflexSessionCreate(authority: MessengerAuthority, args: MessengerToolArguments) {
  const provider = String(args.provider);
  const active = ((await internal(authority, '/api/bot/auto-reply-default')).active ?? []) as string[];
  if (!active.includes(provider)) {
    throw new MessengerToolError('provider_not_signed_in', `${provider} is not signed in. Ask the user to sign in first; nothing was started.`, 409);
  }
  await approve(authority, 'Create a Cortex Reflex test session?', 'cortex.cortex_reflex_session_create',
    'Cortex runs one short turn with this provider (it uses a little of its quota) in a dedicated folder, so a Cortex Reflex test has a session to resume.',
    `Provider: ${provider}\nFirst message: ${SESSION_PROMPT}`);

  const all = operations();
  while (all.size >= MAX_OPERATIONS) all.delete(all.keys().next().value as string);
  const op: SessionOperation = { id: randomUUID(), owner: authority.sessionId, provider, state: 'running', createdAt: new Date().toISOString() };
  all.set(op.id, op);
  void runSessionJob(authority, op);
  return {
    operation: publicOperation(op),
    nextStep: 'Poll cortex_reflex_session_status with operationId (waitMs up to 25000) until it succeeds, then use its sessionId with cortex_reflex_test.',
  };
}

export async function reflexSessionStatus(authority: MessengerAuthority, args: MessengerToolArguments) {
  const op = operations().get(String(args.operationId));
  if (!op || op.owner !== authority.sessionId) {
    throw new MessengerToolError('operation_not_found', 'No such session operation in this conversation (they are kept in memory and lost on restart).', 404);
  }
  const deadline = Date.now() + Number(args.waitMs ?? 0);
  while (op.state === 'running' && Date.now() < deadline) await sleep(500);
  return {
    operation: publicOperation(op),
    nextStep: op.state === 'succeeded' ? 'Use this sessionId with cortex_reflex_test (same provider).'
      : op.state === 'failed' ? 'The session was not created. Tell the user the error; nothing else changed.'
        : 'Still running; poll again.',
  };
}
