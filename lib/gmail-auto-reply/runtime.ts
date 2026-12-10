import path from 'node:path';
import { CORTEX_DATA_DIR } from '../paths';
import { createLocalGoogleCloud } from '../google-account/google-cloud-host';
import { gmailAutoReplyAppInstalled } from './app';
import { classifyGmail } from './classifier';
import { createConnectorAgent, resolveConnectorProvider } from './connector-agent';
import { createConnectorMailbox } from './connector-mailbox';
import { registerGmailAutoReplyControl } from './control-registry';
import { listGmailThreads, readGmailThread, recordGmailThreadEntry, resolveGmailThreadMessage } from './threads';
import { createGmailAutoReplyWorker, GmailAutoReplyError, validateGmailAutoReplyRules, type GmailAutoReplyMailbox } from './worker';

/** One JSON file per handled thread, beside WhatsApp's and Telegram's run directories. */
export const GMAIL_THREADS_DIR = path.join(CORTEX_DATA_DIR, 'gmail-autoreply');

function createRuntime() {
  const mailbox = async () => (await createLocalGoogleCloud()).gmail;
  const google: GmailAutoReplyMailbox = {
    profile: async () => {
      const gmail = await mailbox();
      const status = await gmail.status();
      if (!status.connected || !status.account || !('historyId' in status) || !status.historyId) throw new GmailAutoReplyError('gmail_disconnected');
      if (!status.canSend) throw new GmailAutoReplyError('gmail_send_permission_required');
      return { email: status.account, historyId: status.historyId, connectionRevision: status.connectionRevision };
    },
    history: async (cursor, account) => (await mailbox()).history(cursor, account),
    recent: async (after, account, limit) => (await mailbox()).recent(after, account, limit),
    message: async (id, account) => (await mailbox()).message(id, account),
    reply: async input => (await mailbox()).reply({ ...input, signal: input.signal }),
    findSent: async (id, account) => (await mailbox()).findSent(id, account),
  };
  // The connector path asks the provider chosen for the card to drive its own
  // Gmail connector, so the provider is read per turn, not captured here.
  const connector = createConnectorMailbox({
    run: async input => {
      // Once linked, every turn keeps using the provider the account came from.
      const state = await worker.state();
      return createConnectorAgent(state.connectorProvider ?? state.provider).run(input);
    },
  });
  const pick = async (): Promise<GmailAutoReplyMailbox> => (await worker.state()).source === 'connector' ? connector : google;
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => (await pick()).profile(),
    history: async (cursor, account) => (await pick()).history(cursor, account),
    recent: async (after, account, limit) => (await pick()).recent(after, account, limit),
    message: async (id, account) => (await pick()).message(id, account),
    reply: async input => (await pick()).reply(input),
    findSent: async (id, account) => (await pick()).findSent?.(id, account) ?? null,
  };
  const worker = createGmailAutoReplyWorker({
    statePath: path.join(CORTEX_DATA_DIR, 'gmail-auto-reply', 'state.json'),
    gmail,
    classify: classifyGmail,
    installed: gmailAutoReplyAppInstalled,
    journal: ({ account, message, status, rule, reason, reply, handledAt }) => recordGmailThreadEntry(GMAIL_THREADS_DIR, {
      account,
      threadId: message.threadId,
      entry: {
        messageId: message.id, receivedAt: message.receivedAt, handledAt, status, rule, reason, reply,
        from: message.headers.from ?? null, subject: message.headers.subject ?? null, excerpt: message.body,
      },
    }),
  });

  let controls: Promise<unknown> = Promise.resolve();
  return {
    worker,
    connector,
    mailbox: gmail,
    async connection() {
      const stored = await worker.state();
      if (stored.source === 'connector') {
        // Nothing to ask without spending a provider turn: the account is
        // known once Connect has read it from the connector.
        const linked = Boolean(stored.account);
        return { connected: linked, account: stored.account, canSend: linked, state: linked ? 'connected' as const : 'available' as const };
      }
      const status = await (await mailbox()).status();
      const { connected, account, canSend } = status;
      return { connected, account, canSend, state: connected ? 'connected' as const : 'error' in status ? 'unavailable' as const : 'available' as const };
    },
    control<T>(operation: () => Promise<T>) {
      const queued = controls.then(operation);
      controls = queued.catch(() => {});
      return queued;
    },
    async preview(input: unknown, signal: AbortSignal) {
      const rules = validateGmailAutoReplyRules(input);
      if (!rules.length) return [];
      const { email } = await gmail.profile();
      const ids = await gmail.recent(0, email, 3);
      const results = [];
      for (const id of ids.slice(0, 3)) {
        signal.throwIfAborted();
        const decision = await worker.preview(id, rules, signal, email);
        results.push({
          subject: decision.subject, outcome: decision.outcome, reason: decision.reason,
          ...('body' in decision ? { reply: decision.body } : {}),
        });
      }
      return results;
    },
  };
}

const host = globalThis as typeof globalThis & { __cortexGmailAutoReply?: ReturnType<typeof createRuntime> };
export function gmailAutoReplyRuntime() {
  return host.__cortexGmailAutoReply ??= createRuntime();
}

export async function resumeGmailAutoReply() {
  if (!gmailAutoReplyAppInstalled()) return;
  const { worker } = gmailAutoReplyRuntime();
  if ((await worker.state()).enabled) worker.start();
}

/**
 * One status read for every surface — the sidebar row, the settings dialog and
 * the app's MCP — so they cannot disagree about what the worker is doing.
 */
export async function gmailAutoReplyStatus() {
  const app = gmailAutoReplyRuntime();
  // A locked credential vault or an unreadable Google state must not hide the
  // worker's own state (rules, activity, the off switch) from the user.
  const connection = app.connection().catch((error: unknown) => {
    const code = String((error as { code?: unknown } | null)?.code ?? '');
    return {
      connected: false, account: null, canSend: false, state: 'unavailable' as const,
      error: /^[a-z0-9_]{1,64}$/.test(code) ? code : 'google_unavailable',
    };
  });
  const [current, state] = await Promise.all([connection, app.worker.state()]);
  return { ...state, installed: gmailAutoReplyAppInstalled(), connection: current };
}

/**
 * The write operations shared by the Next route and the host bridge. Each runs
 * through the runtime's control queue so a sidebar click and an MCP call can
 * never interleave an enable with a disable.
 */
const THREAD_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MESSAGE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * The thread journal of the worker's account, for the sidebar and the add-on's
 * MCP: the newest threads, or one thread with its messages. Email text in it
 * is untrusted data.
 */
export async function gmailAutoReplyThreads(input: { threadId?: unknown; limit?: unknown } = {}) {
  const { account } = await gmailAutoReplyRuntime().worker.state();
  if (input.threadId === undefined || input.threadId === null) {
    const limit = Number.isInteger(input.limit) && Number(input.limit) > 0 ? Math.min(Number(input.limit), 200) : 200;
    return { account, threads: listGmailThreads(GMAIL_THREADS_DIR, account).slice(0, limit) };
  }
  if (typeof input.threadId !== 'string' || !THREAD_ID.test(input.threadId)) throw new GmailAutoReplyError('invalid_thread');
  const thread = readGmailThread(GMAIL_THREADS_DIR, input.threadId);
  if (!thread || (account && thread.account !== account)) throw new GmailAutoReplyError('thread_not_found');
  return { thread };
}

export async function controlGmailAutoReply(action: string, input: { rules?: unknown; provider?: unknown; source?: unknown; threadId?: unknown; messageId?: unknown }) {
  const app = gmailAutoReplyRuntime();
  const { worker } = app;
  return app.control(async () => {
    switch (action) {
      case 'save':
        return worker.saveRules(input.rules);
      case 'provider':
        return worker.setProvider(input.provider ?? null);
      case 'source':
        app.connector.reset();
        return worker.setSource(input.source);
      case 'connect': {
        // Reads the account from the provider's Gmail connector and links it.
        if (!gmailAutoReplyAppInstalled()) throw new GmailAutoReplyError('app_not_installed');
        if ((await worker.state()).source !== 'connector') throw new GmailAutoReplyError('invalid_action');
        if (input.provider !== undefined && input.provider !== 'claude' && input.provider !== 'codex') throw new GmailAutoReplyError('invalid_provider');
        // Ask every provider's Gmail connector who it is connected as. With a pick (the user
        // chose among accounts) only that provider is asked.
        const cardProvider = (await worker.state()).provider;
        const first = (() => { try { return resolveConnectorProvider(cardProvider); } catch { return 'claude' as const; } })();
        const providers = input.provider ? [input.provider as 'claude' | 'codex'] : [first, first === 'claude' ? 'codex' as const : 'claude' as const];
        const settled = await Promise.allSettled(providers.map(async provider => ({
          provider, ...(await createConnectorMailbox(createConnectorAgent(provider)).profile()),
        })));
        const found = settled.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
        if (found.length === 0) {
          const failures = settled.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : []);
          const codeOf = (failure: unknown) => String((failure as { code?: unknown } | null)?.code ?? '');
          const soft = ['gmail_connector_unavailable', 'gmail_connector_needs_auth', 'connector_provider_signed_out'];
          // A real fault (a refused tool, a timeout) wins over "this provider has no connector".
          throw failures.find(failure => !soft.includes(codeOf(failure)))
            ?? failures.find(failure => codeOf(failure) === 'gmail_connector_needs_auth') ?? failures[0];
        }
        // Two providers on two different mailboxes: the user decides which one Cortex watches.
        if (new Set(found.map(item => item.email)).size > 1) {
          return { choices: found.map(({ provider, email }) => ({ provider, account: email })) };
        }
        const [chosen] = found;
        app.connector.reset();
        return worker.linkAccount(chosen.email, chosen.connectionRevision ?? null, chosen.provider);
      }
      case 'enable': {
        if (!gmailAutoReplyAppInstalled()) throw new GmailAutoReplyError('app_not_installed');
        const connection = await app.connection();
        if (!connection.connected || !connection.account) throw new GmailAutoReplyError('gmail_disconnected');
        if (!connection.canSend) throw new GmailAutoReplyError('gmail_send_permission_required');
        if (input.rules !== undefined) await worker.saveRules(input.rules);
        // A fresh start asks the connector who it is, never a remembered answer.
        app.connector.reset();
        const state = await worker.enable(connection.account);
        worker.start();
        return state;
      }
      case 'disable': {
        app.connector.reset();
        const state = await worker.stop();
        worker.shutdown();
        return state;
      }
      case 'check':
        await worker.tick();
        return worker.state();
      case 'resolve': {
        // Clears a held message's review flag after the user dealt with it. Sends nothing.
        if (typeof input.threadId !== 'string' || !THREAD_ID.test(input.threadId)
          || typeof input.messageId !== 'string' || !MESSAGE_ID.test(input.messageId)) throw new GmailAutoReplyError('invalid_thread');
        const { account } = await worker.state();
        if (!resolveGmailThreadMessage(GMAIL_THREADS_DIR, { account, threadId: input.threadId, messageId: input.messageId, at: Date.now() })) {
          throw new GmailAutoReplyError('thread_not_found');
        }
        return { resolved: true, thread: readGmailThread(GMAIL_THREADS_DIR, input.threadId) };
      }
      default:
        throw new GmailAutoReplyError('invalid_action');
    }
  });
}

// The App Store host bridge reaches this runtime only through the registry.
registerGmailAutoReplyControl({ status: gmailAutoReplyStatus, control: controlGmailAutoReply, threads: gmailAutoReplyThreads });
