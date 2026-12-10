import { createHash } from 'node:crypto';
import { atomicWriteJson, readBoundedFile } from '../appstore/fs';

const POLL_MS = 60_000;
/** Each connector poll is a provider turn, so it runs less often. */
const CONNECTOR_POLL_MS = 180_000;
const RESYNC_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RULES = 20;
const MAX_REPLY = 8_000;
const MAX_RULE_TEXT = 26_000;
const MAX_STATE_BYTES = 20 * 1024 * 1024;

/** Providers that can classify mail without tools (headless structured inference). */
export const GMAIL_AUTO_REPLY_PROVIDERS = ['claude', 'codex', 'grok'] as const;
export type GmailAutoReplyProvider = (typeof GMAIL_AUTO_REPLY_PROVIDERS)[number];

export function isGmailAutoReplyProvider(value: unknown): value is GmailAutoReplyProvider {
  return typeof value === 'string' && (GMAIL_AUTO_REPLY_PROVIDERS as readonly string[]).includes(value);
}

/** Where mail comes from: Cortex's own Google OAuth app, or the Gmail connector of the chosen provider. */
export const GMAIL_AUTO_REPLY_SOURCES = ['google', 'connector'] as const;
export type GmailAutoReplySource = (typeof GMAIL_AUTO_REPLY_SOURCES)[number];

export function isGmailAutoReplySource(value: unknown): value is GmailAutoReplySource {
  return typeof value === 'string' && (GMAIL_AUTO_REPLY_SOURCES as readonly string[]).includes(value);
}

export interface GmailAutoReplyRule {
  id: string;
  text: string;
}

export interface GmailAutoReplyMessage {
  id: string;
  threadId: string;
  labels: string[];
  headers: Record<string, string>;
  body: string;
  receivedAt: number;
}

export type GmailAutoReplyDecision =
  | { outcome: 'match'; ruleId: string; reply?: string; reason: string }
  | { outcome: 'review' | 'skip'; reason: string };

export interface GmailAutoReplyMailbox {
  profile(): Promise<{ email: string; historyId: string; connectionRevision?: string | null }>;
  history(startHistoryId: string, expectedEmail: string): Promise<{ historyId: string; messageIds: string[] }>;
  recent(afterEpochMs: number, expectedEmail: string, limit?: number): Promise<string[]>;
  message(id: string, expectedEmail: string): Promise<GmailAutoReplyMessage>;
  reply(input: {
    message: GmailAutoReplyMessage;
    body: string;
    outboundMessageId: string;
    expectedEmail: string;
    connectionRevision: string | null;
    signal?: AbortSignal;
    beforeSend(): void;
  }): Promise<{ id: string; status?: 'drafted' }>;
  findSent?(outboundMessageId: string, expectedEmail: string): Promise<string | null>;
}

export interface GmailAutoReplyWorkerOptions {
  statePath: string;
  gmail: GmailAutoReplyMailbox;
  classify(input: {
    message: GmailAutoReplyMessage;
    rules: GmailAutoReplyRule[];
    /** The provider the user picked; null means Cortex's default provider. */
    provider: GmailAutoReplyProvider | null;
    signal?: AbortSignal;
  }): Promise<GmailAutoReplyDecision>;
  pollMs?: number;
  /** Whether the Gmail Auto-Reply app is installed. The worker never runs
   *  (and refuses to enable) without it; omitted means always installed. */
  installed?: () => boolean;
  /** Told about every message the worker answered or held for review (never
   *  skipped mail), e.g. to keep the per-thread journal. Failures are ignored. */
  journal?: (entry: GmailAutoReplyJournalEntry) => void;
}

export interface GmailAutoReplyJournalEntry {
  account: string;
  message: GmailAutoReplyMessage;
  status: 'sent' | 'drafted' | 'review' | 'unknown';
  rule: string | null;
  reason: string | null;
  reply: string | null;
  handledAt: number;
}

type Activity = {
  messageId: string;
  threadId: string;
  status: 'review' | 'sending' | 'sent' | 'drafted' | 'unknown' | 'skipped';
  at: number;
  subject?: string;
  receivedAt?: number;
  ruleId?: string;
  reason?: string;
  sentId?: string;
  draftId?: string;
};

interface StoredState {
  version: 1;
  enabled: boolean;
  account: string | null;
  connectionRevision?: string | null;
  rules: GmailAutoReplyRule[];
  /** Absent in ledgers written before the provider choice existed. */
  provider?: GmailAutoReplyProvider | null;
  /** Absent in ledgers written before the connector choice existed: google. */
  source?: GmailAutoReplySource;
  /** The provider whose Gmail connector the account was linked through. */
  connectorProvider?: GmailAutoReplyProvider | null;
  historyId: string | null;
  enabledAt: number;
  lastCheckedAt: number | null;
  entries: Record<string, Activity>;
}

export class GmailAutoReplyError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function validateGmailAutoReplyRules(input: unknown): GmailAutoReplyRule[] {
  if (!Array.isArray(input) || input.length > MAX_RULES) {
    throw new GmailAutoReplyError('invalid_rules');
  }
  const ids = new Set<string>();
  return input.map((raw: (Partial<GmailAutoReplyRule> & { match?: unknown; reply?: unknown; reference?: unknown }) | null) => {
    if (!raw || typeof raw.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(raw.id) || ids.has(raw.id)) {
      throw new GmailAutoReplyError('invalid_rules');
    }
    let text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (raw.text === undefined && typeof raw.match === 'string' && raw.match.trim()
        && typeof raw.reply === 'string' && raw.reply.trim()) {
      text = [raw.match.trim(), raw.reply.trim(), typeof raw.reference === 'string' ? raw.reference.trim() : '']
        .filter(Boolean).join('\n\n');
    }
    if (!text || text.length > MAX_RULE_TEXT) throw new GmailAutoReplyError('invalid_rules');
    ids.add(raw.id);
    return { id: raw.id, text };
  });
}

function loadState(statePath: string): StoredState {
  const bytes = readBoundedFile(statePath, MAX_STATE_BYTES);
  if (!bytes) {
    return {
      version: 1, enabled: false, account: null, rules: [], historyId: null,
      enabledAt: 0, lastCheckedAt: null, entries: {},
    };
  }
  try {
    const state = JSON.parse(bytes.toString('utf8')) as StoredState;
    if (state?.version !== 1 || typeof state.enabled !== 'boolean'
      || (state.account !== null && typeof state.account !== 'string')
      || (state.historyId !== null && typeof state.historyId !== 'string')
      || !Number.isFinite(state.enabledAt)
      || (state.lastCheckedAt !== null && !Number.isFinite(state.lastCheckedAt))
      || !state.entries || typeof state.entries !== 'object' || Array.isArray(state.entries)
      || (state.enabled && (!state.account || !state.historyId))) {
      throw new Error('Invalid Gmail Auto-Reply state');
    }
    state.rules = validateGmailAutoReplyRules(state.rules);
    if (state.provider !== undefined && state.provider !== null && !isGmailAutoReplyProvider(state.provider)) {
      throw new Error('Invalid Gmail Auto-Reply provider');
    }
    if (state.connectorProvider !== undefined && state.connectorProvider !== null && !isGmailAutoReplyProvider(state.connectorProvider)) {
      throw new Error('Invalid Gmail Auto-Reply connector provider');
    }
    if (state.source !== undefined && !isGmailAutoReplySource(state.source)) throw new Error('Invalid Gmail Auto-Reply source');
    return state;
  } catch {
    // A corrupt ledger must never turn into an empty ledger that can resend.
    throw new GmailAutoReplyError('invalid_worker_state');
  }
}

function errorCode(error: unknown): string {
  return String((error as { code?: unknown } | null)?.code ?? 'sync_failed');
}

function automated(message: GmailAutoReplyMessage, account: string): boolean {
  if (!message.labels.includes('INBOX')
    || message.labels.some((label) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) return true;

  const headers = new Map(Object.entries(message.headers).map(([name, value]) => [name.toLowerCase(), value.trim()]));
  const from = headers.get('from')?.toLowerCase();
  const fromAddress = (from?.match(/<([^<>]+)>\s*$/)?.[1] ?? from)?.trim();
  const autoSubmitted = headers.get('auto-submitted')?.split(';')[0]?.trim().toLowerCase();
  return !fromAddress || fromAddress === account
    || /^(?:no[.-]?reply|do[.-]?not[.-]?reply|mailer-daemon|postmaster)(?:[+@])/i.test(fromAddress)
    || Boolean(autoSubmitted && autoSubmitted !== 'no')
    || Boolean(headers.get('list-id') || headers.get('list-unsubscribe') || headers.get('x-auto-response-suppress'))
    || /^(bulk|list|junk)$/i.test(headers.get('precedence') ?? '');
}

function outboundId(email: string, messageId: string): string {
  const digest = createHash('sha256').update(`${email}\n${messageId}`).digest('hex');
  return `<cortex-auto-reply-${digest}@cortex.invalid>`;
}

export function createGmailAutoReplyWorker({
  statePath, gmail, classify, pollMs = POLL_MS, installed = () => true, journal,
}: GmailAutoReplyWorkerOptions) {
  function record(entry: GmailAutoReplyJournalEntry) {
    try { journal?.(entry); } catch { /* the journal never blocks a reply */ }
  }
  let queue: Promise<unknown> = Promise.resolve();
  let queuedTick: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let suspended = false;
  let error: string | null = null;
  let activeInference: AbortController | undefined;
  let activeDispatch: AbortController | undefined;

  function serialize<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(() => undefined);
    return result;
  }

  function view(state: StoredState) {
    return {
      enabled: state.enabled,
      account: state.account,
      rules: state.rules,
      provider: state.provider ?? null,
      source: state.source ?? 'google',
      connectorProvider: state.connectorProvider ?? null,
      activity: Object.values(state.entries).filter((item) => item.at && item.messageId && item.status !== 'skipped')
        .sort((a, b) => b.at - a.at).slice(0, 40),
      lastCheckedAt: state.lastCheckedAt,
      error,
    };
  }

  async function evaluate(
    message: GmailAutoReplyMessage,
    rules: GmailAutoReplyRule[],
    provider: GmailAutoReplyProvider | null,
    signal?: AbortSignal,
  ) {
    if (rules.length === 0) return { outcome: 'skip', reason: 'No reply rules configured.' } as const;
    const decision = await classify({ message, rules, provider, signal });
    if (decision.outcome !== 'match') return decision;
    const rule = rules.find(({ id }) => id === decision.ruleId);
    const body = decision.reply?.trim();
    if (!rule || !body || body.length > MAX_REPLY) {
      return { outcome: 'review', reason: 'The selected rule did not produce a usable reply.' } as const;
    }
    return { ...decision, body };
  }

  function tick(): Promise<void> {
    if (queuedTick) return queuedTick;
    const currentGeneration = generation;
    const isActive = () => !suspended && currentGeneration === generation;
    queuedTick = serialize(async () => {
      try {
        const state = loadState(statePath);
        if (!isActive() || !state.enabled || !state.historyId || !state.account) return;
        // Uninstalling the app stops replies at once, without touching the
        // ledger: a reinstall resumes from the saved cursor, never resends.
        if (!installed()) {
          error = 'app_not_installed';
          return;
        }
        const account = state.account;
        const checkedAt = Date.now();
        const profile = await gmail.profile();
        if (profile.email.toLowerCase() !== account) throw new GmailAutoReplyError('mailbox_changed');
        const connectionRevision = state.connectionRevision ?? null;
        if ((profile.connectionRevision ?? null) !== connectionRevision) throw new GmailAutoReplyError('gmail_disconnected');

        const persist = () => atomicWriteJson(statePath, state);
        const update = (key: string, activity: Activity) => {
          state.entries[key] = activity;
          persist();
        };
        const previous = Object.entries(state.entries).filter(([key, item]) =>
          key.startsWith(`${account}:`) && (item.status === 'sending' || item.status === 'unknown'));
        for (const [key, item] of previous.slice(-10)) {
          if (!isActive()) return;
          const sentId = await gmail.findSent?.(outboundId(account, item.messageId), account).catch(() => null);
          if (sentId) update(key, { ...item, status: 'sent', sentId });
          else if (item.status === 'sending') update(key, { ...item, status: 'unknown' });
        }

        let changes: { historyId: string; messageIds: string[] };
        try {
          changes = await gmail.history(state.historyId, account);
        } catch (failure) {
          if (errorCode(failure) !== 'history_expired') throw failure;
          const after = Math.max(state.enabledAt, checkedAt - RESYNC_WINDOW_MS);
          changes = { historyId: profile.historyId, messageIds: await gmail.recent(after, account) };
        }

        for (const id of new Set(changes.messageIds)) {
          if (!isActive()) return;
          const key = `${account}:${id}`;
          if (Object.hasOwn(state.entries, key)) continue;
          const message = await gmail.message(id, account).catch((failure: unknown) => {
            if (['message_not_found', 'not_found'].includes(errorCode(failure))) return null;
            throw failure;
          });
          if (!message || message.receivedAt < state.enabledAt) continue;
          const activity = {
            messageId: id, threadId: message.threadId, at: Date.now(), receivedAt: message.receivedAt,
            subject: message.headers.subject?.slice(0, 500),
          };
          if (automated(message, account)) {
            update(key, { ...activity, status: 'skipped' });
            continue;
          }

          activeInference = new AbortController();
          const decision = await evaluate(message, state.rules, state.provider ?? null, activeInference.signal)
            .finally(() => { activeInference = undefined; });
          if (!isActive()) return;
          if (decision.outcome === 'skip') {
            update(key, { ...activity, status: 'skipped' });
            continue;
          }
          const decisionActivity = { ...activity, reason: decision.reason.slice(0, 500) };
          if (decision.outcome === 'review') {
            update(key, { ...decisionActivity, status: 'review' });
            record({ account, message, status: 'review', rule: null, reason: decisionActivity.reason, reply: null, handledAt: Date.now() });
            continue;
          }
          if (decision.outcome !== 'match' || !('body' in decision)) continue;

          // Claim durably before dispatch. On uncertain delivery, only reconcile;
          // never submit the same reply a second time.
          const claimed: Activity = { ...decisionActivity, ruleId: decision.ruleId, status: 'sending' };
          const handled = (status: GmailAutoReplyJournalEntry['status'], reason = decisionActivity.reason) => record({
            account, message, status, reason, handledAt: Date.now(),
            rule: state.rules.find((rule) => rule.id === decision.ruleId)?.text ?? null,
            reply: status === 'sent' || status === 'drafted' ? decision.body : null,
          });
          update(key, claimed);
          let result: { id: string; status?: 'drafted' };
          let cancelled = false;
          activeDispatch = new AbortController();
          try {
            result = await gmail.reply({
              message, body: decision.body, outboundMessageId: outboundId(account, id), expectedEmail: account, connectionRevision,
              signal: activeDispatch.signal,
              beforeSend() {
                if (isActive()) return;
                cancelled = true;
                throw new GmailAutoReplyError('reply_cancelled');
              },
            });
          } catch (failure) {
            if (cancelled) {
              delete state.entries[key];
              persist();
              return;
            }
            const code = errorCode(failure);
            if (code === 'unsafe_reply') {
              update(key, { ...claimed, status: 'review', reason: 'Gmail reply headers need review.' });
              handled('review', 'Gmail reply headers need review.');
              continue;
            }
            if (['reauthorization_required', 'gmail_disconnected', 'mailbox_changed', 'wrong_account', 'rate_limited', 'gmail_send_permission_required'].includes(code)) {
              delete state.entries[key];
              persist();
              throw failure;
            }
            update(key, { ...claimed, status: 'unknown' });
            handled('unknown');
            continue;
          } finally {
            activeDispatch = undefined;
          }
          update(key, result.status === 'drafted'
            ? { ...claimed, status: 'drafted', draftId: result.id }
            : { ...claimed, status: 'sent', sentId: result.id });
          handled(result.status === 'drafted' ? 'drafted' : 'sent');
        }

        if (!isActive()) return;
        state.historyId = changes.historyId;
        state.lastCheckedAt = checkedAt;
        for (const [key, item] of Object.entries(state.entries)) {
          if (item.status === 'skipped' && item.receivedAt !== undefined && item.receivedAt < checkedAt - RESYNC_WINDOW_MS) delete state.entries[key];
        }
        persist();
        error = null;
      } catch (failure) {
        const code = errorCode(failure);
        error = /^[a-z0-9_]{1,64}$/.test(code) ? code : 'sync_failed';
        if (isActive() && ['gmail_disconnected', 'mailbox_changed'].includes(code)) {
          const latest = loadState(statePath);
          atomicWriteJson(statePath, { ...latest, enabled: false });
        }
      }
    }).finally(() => { queuedTick = null; });
    return queuedTick;
  }

  return {
    state: async () => view(loadState(statePath)),
    saveRules: (input: unknown) => serialize(() => {
      const rules = validateGmailAutoReplyRules(input);
      const state = loadState(statePath);
      if (state.enabled && rules.length === 0) throw new GmailAutoReplyError('rules_required');
      state.rules = rules;
      atomicWriteJson(statePath, state);
      return view(state);
    }),
    setProvider: (input: unknown) => serialize(() => {
      if (input !== null && !isGmailAutoReplyProvider(input)) throw new GmailAutoReplyError('invalid_provider');
      const state = loadState(statePath);
      state.provider = input;
      atomicWriteJson(statePath, state);
      return view(state);
    }),
    linkAccount: (email: string, connectionRevision: string | null, connectorProvider: GmailAutoReplyProvider | null = null) => serialize(() => {
      const state = loadState(statePath);
      if (state.enabled) throw new GmailAutoReplyError('stop_before_switching');
      state.account = email.toLowerCase();
      state.connectionRevision = connectionRevision;
      state.connectorProvider = connectorProvider;
      atomicWriteJson(statePath, state);
      error = null;
      return view(state);
    }),
    setSource: (input: unknown) => serialize(() => {
      if (!isGmailAutoReplySource(input)) throw new GmailAutoReplyError('invalid_source');
      const state = loadState(statePath);
      if ((state.source ?? 'google') === input) return view(state);
      // The account differs per source; never swap it under a running worker.
      if (state.enabled) throw new GmailAutoReplyError('stop_before_switching');
      state.source = input;
      state.connectorProvider = null;
      state.account = null;
      state.connectionRevision = null;
      state.historyId = null;
      atomicWriteJson(statePath, state);
      error = null;
      return view(state);
    }),
    enable: (expectedEmail?: string) => serialize(async () => {
      if (!installed()) throw new GmailAutoReplyError('app_not_installed');
      const state = loadState(statePath);
      if (!state.rules.length) throw new GmailAutoReplyError('rules_required');
      const enabledAt = Date.now();
      const profile = await gmail.profile();
      const account = profile.email.toLowerCase();
      if (expectedEmail && expectedEmail.toLowerCase() !== account) throw new GmailAutoReplyError('mailbox_changed');
      const connectionRevision = profile.connectionRevision ?? null;
      if (state.enabled && state.account === account && connectionRevision === (state.connectionRevision ?? null)) return view(state);
      state.enabled = true;
      state.account = account;
      state.connectionRevision = connectionRevision;
      state.enabledAt = enabledAt;
      state.lastCheckedAt = null;
      state.historyId = profile.historyId;
      atomicWriteJson(statePath, state);
      error = null;
      return view(state);
    }),
    stop: () => {
      generation += 1;
      activeInference?.abort();
      activeDispatch?.abort();
      return serialize(() => {
        const state = loadState(statePath);
        state.enabled = false;
        atomicWriteJson(statePath, state);
        error = null;
        return view(state);
      });
    },
    preview: async (messageId: string, overrideRules?: unknown, signal?: AbortSignal, expectedEmail?: string) => {
      const stored = loadState(statePath);
      const rules = overrideRules === undefined ? stored.rules : validateGmailAutoReplyRules(overrideRules);
      const profile = await gmail.profile();
      if (expectedEmail && profile.email !== expectedEmail) throw new GmailAutoReplyError('mailbox_changed');
      const message = await gmail.message(messageId, profile.email);
      const subject = message.headers.subject?.slice(0, 500);
      if (automated(message, profile.email.toLowerCase())) {
        return { subject, outcome: 'skip', reason: 'This message is ineligible for Auto-Reply.' } as const;
      }
      return { subject, ...await evaluate(message, rules, stored.provider ?? null, signal) };
    },
    tick,
    start: () => {
      if (timer) return;
      suspended = false;
      void tick();
      const delay = () => {
        try { return loadState(statePath).source === 'connector' ? Math.max(pollMs, CONNECTOR_POLL_MS) : pollMs; } catch { return pollMs; }
      };
      const schedule = () => {
        timer = setTimeout(() => { void tick().finally(() => { if (timer) schedule(); }); }, delay());
        timer.unref?.();
      };
      schedule();
    },
    shutdown: () => {
      suspended = true;
      generation += 1;
      activeInference?.abort();
      activeDispatch?.abort();
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}
