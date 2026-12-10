import {
  loadOpenbotConfig,
  openbotInstalled,
  openbotTokens,
  supervisorUrl,
} from './openbot-config';
import { appendAudit } from './openbot-audit';
import {
  evaluateActionPolicy,
  loadPolicy,
  type PolicyContext,
  type PolicyDecision,
} from './openbot-policy';

/**
 * The gateway in front of every bot.
 *
 * This is the piece OpenBot's `server` would be, reduced to what Cortex needs.
 * Nothing reaches a bot's container except through `act()`, and `act()` does
 * the same four things upstream's gateway does, in the same order:
 *
 *   1. resolve the target from a snapshot THIS process fetched — never from
 *      what the caller said it was clicking;
 *   2. evaluate the policy;
 *   3. write the audit row for the decision;
 *   4. call the computer only when the decision forwards, and write a second
 *      row if a forwarded action then fails.
 *
 * Doing it in that order is the whole point. A refusal that is recorded after
 * the action has run is not a refusal, and a decision made on a caller-supplied
 * element label is not a decision.
 */

export interface ComputerState {
  botId: string;
  container: string;
  status: string;
  startedAt?: string;
  port?: number;
  url?: string;
}

export class OpenbotError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = 'OpenbotError';
  }
}

/** Same rule the supervisor holds bot ids to, applied before one is sent there. */
export function isPlainBotId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 64
    && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
}

function assertInstalled(): void {
  if (!openbotInstalled()) {
    throw new OpenbotError('OpenBot is not installed. Install it from the App Store first.', 409);
  }
}

async function supervisorFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  assertInstalled();
  const { supervisor } = openbotTokens();
  if (!supervisor) {
    throw new OpenbotError('The OpenBot supervisor token is missing. Repair OpenBot from the App Store.', 409);
  }
  let response: Response;
  try {
    response = await fetch(`${supervisorUrl()}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        authorization: `Bearer ${supervisor}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
  } catch (error) {
    // A supervisor that cannot be reached is almost always Docker Desktop being
    // off, and saying so beats surfacing a connection-refused stack trace.
    throw new OpenbotError(
      `The OpenBot supervisor is not answering on ${supervisorUrl()}. Is Docker running? (${error instanceof Error ? error.message : String(error)})`,
      503,
    );
  }
  const body = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) {
    throw new OpenbotError(body?.error ?? `The supervisor answered ${response.status}.`, response.status);
  }
  return body;
}

export async function supervisorHealth(): Promise<{ status: string; docker: boolean }> {
  return await supervisorFetch('/health') as { status: string; docker: boolean };
}

export async function listComputers(): Promise<ComputerState[]> {
  const body = await supervisorFetch('/computers') as { computers?: ComputerState[] };
  return (body.computers ?? []).map((computer) => ({
    ...computer,
    // `listOwned` reports the published port but not how to reach it; every
    // other path in this file wants a url, so it is derived once here.
    url: computer.url ?? (computer.port ? `http://127.0.0.1:${computer.port}` : undefined),
  }));
}

/**
 * Start this bot's computer, or hand back the one already running.
 *
 * The container cap is enforced here rather than in the supervisor, which has
 * no opinion on how many Chromium containers a laptop can afford. A bot that is
 * already running is never counted against the cap, so `ensure` on a running
 * bot cannot fail because the host is full of that same bot.
 */
export async function ensureComputer(botId: string): Promise<ComputerState> {
  if (!isPlainBotId(botId)) {
    throw new OpenbotError('A bot id may contain only letters, digits, hyphen and underscore.', 400);
  }
  const { containerCap } = loadOpenbotConfig();
  const running = (await listComputers()).filter((computer) => computer.status === 'running');
  if (running.length >= containerCap && !running.some((computer) => computer.botId === botId)) {
    throw new OpenbotError(
      `${running.length} bot computers are already running and the limit is ${containerCap}. Stop one, or raise the limit in OpenBot → Settings.`,
      409,
    );
  }
  const state = await supervisorFetch(`/computers/${botId}/ensure`, { method: 'POST' }) as ComputerState;
  // Only when this actually STARTED something. `ensure` on a running bot is a
  // no-op, and auditing it wrote a row for every call that passed through here
  // — the control poll runs every two seconds, so the trail filled with
  // `computer.ensured` and the refusals it exists to show scrolled away.
  if (!running.some((computer) => computer.botId === botId)) {
    appendAudit({ event: 'computer.ensured', botId, detail: state.container });
  }
  if (state.url) memoryOf(botId).computerUrl = state.url;
  return state;
}

export async function stopComputer(botId: string): Promise<boolean> {
  if (!isPlainBotId(botId)) throw new OpenbotError('That is not a usable bot id.', 400);
  const body = await supervisorFetch(`/computers/${botId}/stop`, { method: 'POST' }) as { stopped?: boolean };
  appendAudit({ event: 'computer.stopped', botId });
  forgetBot(botId);
  return body.stopped === true;
}

/** Destroys the container, its browser profile and its workspace. */
export async function resetComputer(botId: string): Promise<boolean> {
  if (!isPlainBotId(botId)) throw new OpenbotError('That is not a usable bot id.', 400);
  const body = await supervisorFetch(`/computers/${botId}/reset`, { method: 'POST' }) as { reset?: boolean };
  appendAudit({ event: 'computer.reset', botId });
  forgetBot(botId);
  return body.reset === true;
}

// ── What this process knows about each bot ────────────────────────────────
//
// The snapshot is held HERE, not taken from the caller. `element.name` in a
// policy rule is only worth anything if it came from a page this process read.

interface BotMemory {
  /**
   * Where this bot's container answers.
   *
   * Cached so an action costs one request rather than three: without it every
   * call re-ensured the computer and re-listed every container just to learn an
   * address that had not changed. Cleared whenever the container goes away, and
   * re-resolved on the first transport error, so a stale entry costs one retry
   * rather than a wrong answer.
   */
  computerUrl?: string;
  url: string;
  snapshotId?: number;
  elements: Map<string, { ref: string; role: string; name: string; type?: string }>;
}

declare global {
  // eslint-disable-next-line no-var
  var __openbotBots: Map<string, BotMemory> | undefined;
}

function bots(): Map<string, BotMemory> {
  if (!global.__openbotBots) global.__openbotBots = new Map();
  return global.__openbotBots;
}

function memoryOf(botId: string): BotMemory {
  const existing = bots().get(botId);
  if (existing) return existing;
  const fresh: BotMemory = { url: '', elements: new Map() };
  bots().set(botId, fresh);
  return fresh;
}

function forgetBot(botId: string): void {
  bots().delete(botId);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

// ── The computer, behind the gateway ──────────────────────────────────────

async function computerUrlFor(botId: string): Promise<string> {
  const cached = memoryOf(botId).computerUrl;
  if (cached) return cached;
  const state = await ensureComputer(botId);
  if (!state.url) {
    throw new OpenbotError("This bot's computer reported no address to reach it on.", 503);
  }
  return state.url;
}

async function computerFetch(
  botId: string,
  path: string,
  init: RequestInit = {},
  retryOnTransportError = true,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = await computerUrlFor(botId);
  const { computer } = openbotTokens();
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        'x-openbot-computer-token': computer,
        'x-openbot-bot-id': botId,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
  } catch (error) {
    // The container was replaced and the published port moved, or it is simply
    // gone. Forget the address and let `ensure` answer once; a second failure
    // is a real one.
    if (retryOnTransportError) {
      memoryOf(botId).computerUrl = undefined;
      return computerFetch(botId, path, init, false);
    }
    throw new OpenbotError(
      `This bot's computer is not answering (${error instanceof Error ? error.message : String(error)}).`,
      503,
    );
  }
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { status: response.status, body };
}

/** Every verb the gateway will forward, and what each one means to a policy rule. */
const ACTIONS = {
  navigate: { path: '/navigate', method: 'POST', tool: 'computer_navigate', intent: 'navigate' },
  snapshot: { path: '/snapshot', method: 'POST', tool: 'computer_snapshot', intent: 'read' },
  // Where the bot is and what the page says, without touching it. `snapshot`
  // answers the same question but stamps every element on the way, which
  // invalidates any ref already handed out — too expensive to call just to put
  // a URL in an address bar.
  read: { path: '/read', method: 'GET', tool: 'computer_read', intent: 'read' },
  screenshot: { path: '/screenshot', method: 'GET', tool: 'computer_screenshot', intent: 'read' },
  click: { path: '/click', method: 'POST', tool: 'computer_click', intent: 'activate' },
  type: { path: '/type', method: 'POST', tool: 'computer_type', intent: 'type' },
  key: { path: '/key', method: 'POST', tool: 'computer_key', intent: 'type' },
  scroll: { path: '/scroll', method: 'POST', tool: 'computer_scroll', intent: 'read' },
  read_file: { path: '/files/read', method: 'POST', tool: 'computer_read_file', intent: 'read_file' },
  list_files: { path: '/files/list', method: 'POST', tool: 'computer_list_files', intent: 'list_files' },
  write_file: { path: '/files/write', method: 'POST', tool: 'computer_write_file', intent: 'write_file' },
  exec: { path: '/exec', method: 'POST', tool: 'computer_exec', intent: 'run_command' },
} as const;

export type ActionName = keyof typeof ACTIONS;

export function isActionName(value: unknown): value is ActionName {
  return typeof value === 'string' && Object.hasOwn(ACTIONS, value);
}

function fileContext(rawPath: unknown): PolicyContext['file'] | undefined {
  if (typeof rawPath !== 'string' || !rawPath) return undefined;
  const name = rawPath.split('/').pop() ?? rawPath;
  const dot = name.lastIndexOf('.');
  return {
    path: rawPath,
    name,
    // Without the dot and lower-cased, so `file.extension == "env"` is the rule
    // somebody writes rather than the one they get wrong twice first.
    extension: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
  };
}

/**
 * Build the context a rule is evaluated against.
 *
 * Throws when an action names an element this process has never seen. That is
 * the fail-closed half of "resolve the target from the server-held snapshot":
 * a ref we cannot resolve is a ref we cannot describe, and evaluating a deny
 * rule about `element.name` against an empty name would quietly permit exactly
 * the click the rule exists to stop.
 */
function contextFor(
  botId: string,
  action: ActionName,
  body: Record<string, unknown>,
): PolicyContext {
  const spec = ACTIONS[action];
  const memory = memoryOf(botId);
  const context: PolicyContext = {
    tool: { name: spec.tool },
    bot: { id: botId },
    page: { url: memory.url, host: hostOf(memory.url) },
    intent: spec.intent,
  };

  if (typeof body.ref === 'string') {
    const element = memory.elements.get(body.ref);
    if (!element) {
      throw new OpenbotError(
        `That element is from a snapshot this bot no longer holds. Take a new snapshot, then act on a ref from it.`,
        409,
      );
    }
    context.element = element;
  }

  if (action === 'key' && typeof body.key === 'string') {
    context.key = body.key;
    // Enter and Space press whatever has focus, so they are an activation
    // however they are spelled. A rule about clicking a button that did not
    // also cover these would be bypassed by pressing one.
    if (body.key === 'Enter' || body.key === ' ') context.intent = 'activate';
  }
  if (action === 'type' && body.submit === true) {
    // A type carrying `submit` ends in Enter, so it activates.
    context.key = 'Enter';
    context.intent = 'activate';
  }
  if (action === 'navigate' && typeof body.url === 'string') {
    // The page a rule is about is the one being opened, not the one being left.
    context.page = { url: body.url, host: hostOf(body.url) };
  }
  const file = fileContext(body.path);
  if (file && (action === 'read_file' || action === 'write_file' || action === 'list_files')) {
    context.file = file;
  }
  if (action === 'exec' && typeof body.command === 'string') {
    context.command = body.command;
  }
  return context;
}

/**
 * The computer's wire format doesn't match what this codebase — and the MCP
 * tool schema a model reads — calls the same thing: a write takes `contents`,
 * not `content`; a read answers with `text`, not `content`; a listing's
 * entries carry `kind: 'file' | 'folder'`, not `type: 'directory'`. Translated
 * here, the one place that already owns every other wire-format decision for
 * an action, so nothing above `act()` has to know the computer's own naming.
 */
function toWireBody(action: ActionName, body: Record<string, unknown>): Record<string, unknown> {
  if (action === 'write_file' && typeof body.content === 'string') {
    const { content, ...rest } = body;
    return { ...rest, contents: content };
  }
  return body;
}

function fromWireResult(action: ActionName, result: Record<string, unknown>): Record<string, unknown> {
  if (action === 'read_file' && typeof result.text === 'string') {
    return { ...result, content: result.text };
  }
  if (action === 'list_files' && Array.isArray(result.entries)) {
    const entries = (result.entries as Array<Record<string, unknown>>).map((entry) => ({
      ...entry,
      type: entry.kind === 'folder' ? 'directory' : 'file',
    }));
    return { ...result, entries };
  }
  return result;
}

/** Remember what the computer just told us about the page. */
function remember(botId: string, action: ActionName, body: Record<string, unknown>): void {
  const memory = memoryOf(botId);
  if (typeof body.url === 'string') memory.url = body.url;
  if (action === 'snapshot') {
    memory.snapshotId = typeof body.snapshotId === 'number' ? body.snapshotId : undefined;
    memory.elements = new Map();
    const elements = Array.isArray(body.elements) ? body.elements : [];
    for (const raw of elements) {
      const element = raw as { ref?: unknown; role?: unknown; name?: unknown };
      if (typeof element.ref !== 'string') continue;
      memory.elements.set(element.ref, {
        ref: element.ref,
        role: typeof element.role === 'string' ? element.role : '',
        name: typeof element.name === 'string' ? element.name : '',
      });
    }
  }
  if (action === 'navigate') {
    // A new document wipes every stamp the computer handed out, so every ref we
    // are holding is meaningless.
    memory.elements = new Map();
    memory.snapshotId = undefined;
  }
}

export interface ActionResult {
  ok: boolean;
  status: number;
  decision: PolicyDecision;
  body: Record<string, unknown>;
}

/** Who asked for an action. Provenance for the trail, not a permission level. */
export type Actor = 'session' | 'dashboard';

/**
 * Do one thing on a bot's computer, if the policy permits it.
 *
 * The decision is recorded before the action runs, which is what makes the
 * activity log an audit trail rather than a log of things that happened to
 * succeed.
 */
export async function act(
  botId: string,
  action: ActionName,
  body: Record<string, unknown> = {},
  actor: Actor = 'dashboard',
): Promise<ActionResult> {
  if (!isPlainBotId(botId)) throw new OpenbotError('That is not a usable bot id.', 400);
  const spec = ACTIONS[action];
  const context = contextFor(botId, action, body);
  const decision = evaluateActionPolicy(loadPolicy(), context);

  appendAudit({
    event: decision.allowed ? 'action.allowed' : 'action.refused',
    botId,
    actor,
    tool: spec.tool,
    matched: decision.matched,
    source: decision.source,
    mode: decision.mode,
    host: context.page.host || undefined,
    path: context.file?.path,
    command: context.command,
    detail: decision.allowed ? undefined : decision.reason,
  });

  if (!decision.forward) {
    return { ok: false, status: 403, decision, body: { error: decision.reason } };
  }

  const request: RequestInit = { method: spec.method };
  if (spec.method === 'POST') request.body = JSON.stringify(toWireBody(action, body));
  const { status, body: raw } = await computerFetch(botId, spec.path, request);
  const result = fromWireResult(action, raw);

  if (status >= 400) {
    appendAudit({
      event: 'action.failed',
      botId,
      actor,
      tool: spec.tool,
      detail: typeof result.error === 'string' ? result.error : `The computer answered ${status}.`,
    });
    return { ok: false, status, decision, body: result };
  }

  remember(botId, action, result);
  return { ok: true, status, decision, body: result };
}

// ── Human control ─────────────────────────────────────────────────────────
//
// Not policy-gated. A person taking the wheel of their own browser is not a bot
// action, and a policy that could lock somebody out of their own machine while
// a bot held it would be a hazard rather than a control. They are still audited.

export async function controlState(botId: string): Promise<Record<string, unknown>> {
  const { body } = await computerFetch(botId, '/control');
  return body;
}

export async function takeControl(botId: string): Promise<Record<string, unknown>> {
  const { body } = await computerFetch(botId, '/control/take', { method: 'POST', body: '{}' });
  appendAudit({ event: 'computer.control_taken', botId });
  return body;
}

export async function releaseControl(botId: string): Promise<Record<string, unknown>> {
  const { body } = await computerFetch(botId, '/control/release', { method: 'POST', body: '{}' });
  appendAudit({ event: 'computer.control_released', botId });
  return body;
}

/**
 * Hand the browser one value the bot must not be told.
 *
 * The value goes from this call to the browser and is never returned, never
 * logged, and never put in the transcript. The audit row records that a secret
 * was supplied and how long it was, which is the most that can be recorded
 * without the trail becoming the leak.
 */
export async function supplySecret(botId: string, value: string): Promise<Record<string, unknown>> {
  const { body } = await computerFetch(botId, '/human/secret', {
    method: 'POST',
    body: JSON.stringify({ value }),
  });
  appendAudit({ event: 'secret.supplied', botId, characters: value.length });
  return body;
}
