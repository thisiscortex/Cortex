import crypto from 'crypto';

/**
 * Process-scoped credentials for Cortex MCP children running inside a Codex
 * app-server.
 *
 * A turn-scoped token baked into an MCP child's env makes every turn's spawn
 * options differ, so a process could never serve a second turn. Instead one
 * lease is minted per Codex session process and the turn is resolved when the
 * MCP calls back: Codex sends the calling thread and its turn id in every
 * `tools/call` `_meta` (`threadId`, `x-codex-turn-metadata.turn_id`). The host
 * accepts the call only when the lease is bound to that thread and that turn
 * id is the provider turn of the Cortex turn running there now, so a lease is
 * exactly as powerful as the old per-turn token and only during a turn.
 *
 * Each MCP child gets its own scoped lease and resolves only its own scope's
 * credentials; the route still mints and revokes those per turn as before.
 *
 * A Claude CLI uses the same leases, but its `_meta` names neither session nor
 * turn. A Claude lease therefore records the Cortex turn running on it, and the
 * lease alone resolves to that turn. It is refused when no turn is running.
 */

/** One Cortex MCP family per scope; a scoped lease never reads another scope. */
export const CODEX_LEASE_SCOPES = ['cortex', 'crm', 'concierge', 'app-approval'] as const;
export type CodexLeaseScope = typeof CODEX_LEASE_SCOPES[number];
export type CodexTurnCredentials = Partial<Record<CodexLeaseScope, Record<string, string>>>;

/** What a Codex turn hands its spawn-spec builders. */
export interface CodexLeaseHandle {
  token: string;
  createdAt: number;
  scoped: Record<CodexLeaseScope, string>;
}

/** Stable approval "turn id" for third-party app MCPs, resolved by the host. */
const APP_APPROVAL_REFERENCE_PREFIX = 'codex-lease:';

interface Lease {
  /** The Codex thread the lease serves; null until a new thread's id is known. */
  threadId: string | null;
  createdAt: number;
  scoped: Record<CodexLeaseScope, string>;
  /** Live app-server processes spawned with this lease in their MCP env. */
  processes: number;
  /** Present on a Claude lease only: turns resolve from here, not from `_meta`. */
  claude?: ClaudeLeaseState;
}

interface ClaudeLeaseState {
  turn: { cortexTurnId: string; credentials: CodexTurnCredentials } | null;
  lastUsedAt: number;
}

interface ProviderTurn {
  providerTurnId: string;
  cortexTurnId: string;
  credentials: CodexTurnCredentials;
}

interface ScopedLease {
  lease: string;
  scope: CodexLeaseScope;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexCodexSessionLeases: Map<string, Lease> | undefined;
  // eslint-disable-next-line no-var
  var __cortexCodexLeaseByThread: Map<string, string> | undefined;
  // eslint-disable-next-line no-var
  var __cortexCodexProviderTurns: Map<string, ProviderTurn> | undefined;
  // eslint-disable-next-line no-var
  var __cortexCodexScopedLeases: Map<string, ScopedLease> | undefined;
}

/** A lease never bound to a thread (its first turn failed before thread/start). */
const UNBOUND_LEASE_TTL_MS = 30 * 60_000;
/** A Claude lease outlives each CLI process so the session's spawn inputs stay the same. */
const CLAUDE_IDLE_LEASE_TTL_MS = 3 * 60 * 60_000;
const MAX_LEASES = 256;
const LEASE_PATTERN = /^[a-f0-9]{64}$/;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,512}$/;

const leases: Map<string, Lease> = globalThis.__cortexCodexSessionLeases ??= new Map();
const leaseByThread: Map<string, string> = globalThis.__cortexCodexLeaseByThread ??= new Map();
const providerTurns: Map<string, ProviderTurn> = globalThis.__cortexCodexProviderTurns ??= new Map();
const scopedLeases: Map<string, ScopedLease> = globalThis.__cortexCodexScopedLeases ??= new Map();

function newToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function dropLease(token: string): void {
  const lease = leases.get(token);
  if (!lease) return;
  leases.delete(token);
  for (const scoped of Object.values(lease.scoped)) scopedLeases.delete(scoped);
  if (lease.threadId && leaseByThread.get(lease.threadId) === token) leaseByThread.delete(lease.threadId);
}

function prune(now = Date.now()): void {
  for (const [token, lease] of leases) {
    if (lease.claude?.turn) continue;
    if (!lease.threadId && now - lease.createdAt >= UNBOUND_LEASE_TTL_MS) dropLease(token);
    else if (lease.claude && now - lease.claude.lastUsedAt >= CLAUDE_IDLE_LEASE_TTL_MS) dropLease(token);
  }
  while (leases.size > MAX_LEASES) dropLease(leases.keys().next().value!);
}

function same(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function handleFor(token: string, lease: Lease): CodexLeaseHandle {
  return { token, createdAt: lease.createdAt, scoped: { ...lease.scoped } };
}

/**
 * The lease for the process that will run `threadId`'s next turn: the live
 * one when a process already serves the thread (its spawn options must not
 * change), else a new one. A new thread gets an unbound lease that
 * `bindCodexSessionLease` ties to the id Codex assigns.
 */
export function codexSessionLeaseHandle(threadId: string | undefined): CodexLeaseHandle {
  prune();
  const existing = threadId ? leaseByThread.get(threadId) : undefined;
  const live = existing ? leases.get(existing) : undefined;
  if (existing && live) return handleFor(existing, live);
  const token = newToken();
  const scoped = Object.fromEntries(CODEX_LEASE_SCOPES.map((scope) => [scope, newToken()])) as Record<CodexLeaseScope, string>;
  const lease: Lease = { threadId: threadId || null, createdAt: Date.now(), scoped, processes: 0 };
  leases.set(token, lease);
  for (const scope of CODEX_LEASE_SCOPES) scopedLeases.set(scoped[scope], { lease: token, scope });
  if (threadId) leaseByThread.set(threadId, token);
  return handleFor(token, lease);
}

/** Namespaced so a Claude session id can never select or bind a Codex lease. */
function claudeLeaseKey(sessionId: string): string {
  return `claude:${sessionId}`;
}

/** The lease for `sessionId`'s next Claude turn; a new session gets an unbound one. */
export function claudeSessionLeaseHandle(sessionId: string | undefined): CodexLeaseHandle {
  const handle = codexSessionLeaseHandle(sessionId ? claudeLeaseKey(sessionId) : undefined);
  const lease = leases.get(handle.token)!;
  lease.claude ??= { turn: null, lastUsedAt: Date.now() };
  lease.claude.lastUsedAt = Date.now();
  return handle;
}

/** Ties a new Claude session's lease to the id the CLI assigned. */
export function bindClaudeSessionLease(token: string, sessionId: string): void {
  bindCodexSessionLease(token, claudeLeaseKey(sessionId));
}

/** A Cortex turn is running on this Claude lease; its MCP calls may now resolve. */
export function recordClaudeLeaseTurn(token: string, cortexTurnId: string, credentials: CodexTurnCredentials = {}): void {
  const state = leases.get(token)?.claude;
  if (!state || !ID_PATTERN.test(cortexTurnId)) return;
  state.turn = { cortexTurnId, credentials };
  state.lastUsedAt = Date.now();
}

/** The Cortex turn ended; a later turn already recorded on the lease is left alone. */
export function clearClaudeLeaseTurn(token: string, cortexTurnId: string): void {
  const state = leases.get(token)?.claude;
  if (!state) return;
  state.lastUsedAt = Date.now();
  if (state.turn?.cortexTurnId === cortexTurnId) state.turn = null;
}

/** The process-wide lease token alone (the `cortex_context` question path). */
export function codexSessionLease(threadId: string | undefined): string {
  return codexSessionLeaseHandle(threadId).token;
}

/** Ties a new thread's lease to the thread id Codex assigned. A bound lease never moves. */
export function bindCodexSessionLease(token: string, threadId: string): void {
  const lease = leases.get(token);
  if (!lease || !ID_PATTERN.test(threadId)) return;
  if (lease.threadId && lease.threadId !== threadId) return;
  lease.threadId = threadId;
  leaseByThread.set(threadId, token);
}

/**
 * An app-server process was spawned with this lease in its MCP env. A lease is
 * owned by processes, not by a thread: a replacement process may spawn with
 * the lease while the process it replaces is still being terminated.
 */
export function retainCodexSessionLease(token: string): void {
  const lease = leases.get(token);
  if (lease) lease.processes += 1;
}

/** A process spawned with this lease exited; with none left, its MCP authority ends. */
export function releaseCodexSessionLeaseProcess(token: string): void {
  const lease = leases.get(token);
  if (!lease) return;
  lease.processes = Math.max(0, lease.processes - 1);
  if (lease.processes === 0) dropLease(token);
}

/** Drops `threadId`'s lease outright (tests, and a thread that is gone). */
export function releaseCodexSessionLease(threadId: string): void {
  const token = leaseByThread.get(threadId);
  if (token) dropLease(token);
}

/** A Cortex turn started a provider turn on `threadId`; MCP calls for it may now resolve. */
export function recordCodexProviderTurn(
  threadId: string,
  providerTurnId: string,
  cortexTurnId: string,
  credentials: CodexTurnCredentials = {},
): void {
  if (!ID_PATTERN.test(threadId) || !ID_PATTERN.test(providerTurnId) || !ID_PATTERN.test(cortexTurnId)) return;
  providerTurns.set(threadId, { providerTurnId, cortexTurnId, credentials });
}

/** The Cortex turn ended; later calls carrying its provider turn id are refused. */
export function clearCodexProviderTurn(threadId: string, cortexTurnId: string): void {
  if (providerTurns.get(threadId)?.cortexTurnId === cortexTurnId) providerTurns.delete(threadId);
}

function runningTurn(token: string, threadId: string, providerTurnId: string | null): ProviderTurn | null {
  const lease = leases.get(token);
  if (!lease?.threadId || !same(lease.threadId, threadId)) return null;
  const turn = providerTurns.get(threadId);
  if (!turn) return null;
  if (providerTurnId !== null && !same(turn.providerTurnId, providerTurnId)) return null;
  return turn;
}

/**
 * The Cortex turn an MCP call belongs to, or null when the lease is unknown,
 * bound to another thread, or the call's provider turn is not the one running.
 */
export function resolveCodexLeaseTurn(input: { lease: string; threadId: string; providerTurnId: string }): string | null {
  if (!LEASE_PATTERN.test(input.lease)) return null;
  const claude = leases.get(input.lease)?.claude;
  if (claude) return claude.turn?.cortexTurnId ?? null;
  if (!ID_PATTERN.test(input.threadId) || !ID_PATTERN.test(input.providerTurnId)) return null;
  return runningTurn(input.lease, input.threadId, input.providerTurnId)?.cortexTurnId ?? null;
}

/**
 * A scoped MCP call's turn and its own scope's credentials, under the same
 * thread + provider-turn checks as `resolveCodexLeaseTurn`.
 */
export function resolveCodexScopedLease(input: { lease: string; threadId: string; providerTurnId: string }): {
  scope: CodexLeaseScope;
  turnId: string;
  credentials: Record<string, string>;
} | null {
  if (!LEASE_PATTERN.test(input.lease)) return null;
  const scoped = scopedLeases.get(input.lease);
  if (!scoped || scoped.scope === 'app-approval') return null;
  const claude = leases.get(scoped.lease)?.claude;
  if (claude) {
    if (!claude.turn) return null;
    return { scope: scoped.scope, turnId: claude.turn.cortexTurnId, credentials: { ...(claude.turn.credentials[scoped.scope] ?? {}) } };
  }
  if (!ID_PATTERN.test(input.threadId) || !ID_PATTERN.test(input.providerTurnId)) return null;
  const turn = runningTurn(scoped.lease, input.threadId, input.providerTurnId);
  if (!turn) return null;
  return { scope: scoped.scope, turnId: turn.cortexTurnId, credentials: { ...(turn.credentials[scoped.scope] ?? {}) } };
}

/** The approval "turn id" an app MCP keeps for the life of its process. */
export function codexAppApprovalReference(handle: CodexLeaseHandle): string {
  return `${APP_APPROVAL_REFERENCE_PREFIX}${handle.scoped['app-approval']}`;
}

export function isCodexAppApprovalReference(value: string): boolean {
  return value.startsWith(APP_APPROVAL_REFERENCE_PREFIX);
}

/**
 * The Cortex turn an app MCP's approval reference stands for: the turn running
 * on the lease's thread now. Third-party app MCPs cannot forward Codex `_meta`,
 * so the thread binding alone decides; with no running turn there is none.
 */
export function resolveCodexAppApprovalReference(reference: string): string | null {
  if (!isCodexAppApprovalReference(reference)) return null;
  const scoped = scopedLeases.get(reference.slice(APP_APPROVAL_REFERENCE_PREFIX.length));
  if (!scoped || scoped.scope !== 'app-approval') return null;
  const lease = leases.get(scoped.lease);
  if (lease?.claude) return lease.claude.turn?.cortexTurnId ?? null;
  if (!lease?.threadId) return null;
  return runningTurn(scoped.lease, lease.threadId, null)?.cortexTurnId ?? null;
}

export function isCodexSessionLease(value: unknown): value is string {
  return typeof value === 'string' && LEASE_PATTERN.test(value);
}
