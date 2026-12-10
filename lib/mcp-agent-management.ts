import { createHash, randomUUID } from 'node:crypto';
import type { EngineKind } from './engines/types';
import { listNativeAgentMcps, changeNativeAgentMcp } from './native-agent-mcp';
import {
  addMcpServer,
  listMcpServers,
  removeMcpServer,
  validateMcpServerInput,
  type McpServer,
  type McpServerInput,
} from './mcp';

export const MCP_AGENT_TOOL_NAMES = new Set([
  'mcp_list', 'mcp_add', 'mcp_remove', 'mcp_confirm', 'mcp_cancel',
] as const);
export type McpAgentToolName = 'mcp_list' | 'mcp_add' | 'mcp_remove' | 'mcp_confirm' | 'mcp_cancel';
export const MCP_AGENT_SUPPORTED_PROVIDERS = new Set<EngineKind>(['claude', 'codex', 'meta', 'antigravity']);

const PENDING_TTL_MS = 10 * 60_000;
const MAX_NAME_CHARS = 128;
const MAX_COMMAND_CHARS = 4096;
const MAX_ARG_CHARS = 4096;
const MAX_ARGS = 64;
const MAX_ENV_KEYS = 64;
const MAX_ENV_VALUE_CHARS = 8192;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NEW_NAME_RE = /^[A-Za-z0-9_-]+$/;
// eslint-disable-next-line no-control-regex
const EXISTING_NAME_RE = /^[^\x00-\x1f\x7f]+$/;

export class McpAgentToolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'McpAgentToolError';
  }
}

type McpListArguments = { refresh?: boolean };
type McpPendingArguments = { pendingId: string };
export type McpAgentArguments = McpListArguments | McpServerInput | { name: string } | McpPendingArguments;

function record(raw: unknown, label = 'Arguments'): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new McpAgentToolError('invalid_arguments', `${label} must be an object.`);
  }
  return raw as Record<string, unknown>;
}

function exactKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const unexpected = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unexpected.length) {
    throw new McpAgentToolError('invalid_arguments', `Unexpected field${unexpected.length === 1 ? '' : 's'}: ${unexpected.join(', ')}.`);
  }
}

function boundedString(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new McpAgentToolError('invalid_arguments', `${label} must be a non-empty string of at most ${maximum} characters.`);
  }
  return value.trim();
}

function parsePendingArguments(raw: unknown): McpPendingArguments {
  const input = record(raw);
  exactKeys(input, ['pendingId']);
  return { pendingId: boundedString(input.pendingId, 'pendingId', 200) };
}

function parseAddArguments(raw: unknown): McpServerInput {
  const input = record(raw);
  exactKeys(input, ['name', 'transport', 'command', 'args', 'url', 'env']);
  const name = boundedString(input.name, 'name', MAX_NAME_CHARS);
  if (!NEW_NAME_RE.test(name)) {
    throw new McpAgentToolError('invalid_arguments', 'Server name must contain only letters, numbers, hyphens, and underscores.');
  }
  if (input.transport !== 'stdio' && input.transport !== 'http') {
    throw new McpAgentToolError('invalid_arguments', 'transport must be stdio or http.');
  }
  const transport = input.transport;
  let command: string | undefined;
  let args: string[] | undefined;
  let url: string | undefined;
  if (transport === 'stdio') {
    if (input.url !== undefined) throw new McpAgentToolError('invalid_arguments', 'url is not accepted for a stdio server.');
    command = boundedString(input.command, 'command', MAX_COMMAND_CHARS);
    if (input.args !== undefined) {
      if (!Array.isArray(input.args) || input.args.length > MAX_ARGS
        || input.args.some((arg) => typeof arg !== 'string' || arg.length > MAX_ARG_CHARS)) {
        throw new McpAgentToolError('invalid_arguments', `args must contain at most ${MAX_ARGS} strings of at most ${MAX_ARG_CHARS} characters.`);
      }
      args = [...input.args];
    }
  } else {
    if (input.command !== undefined || input.args !== undefined) {
      throw new McpAgentToolError('invalid_arguments', 'command and args are not accepted for an http server.');
    }
    url = boundedString(input.url, 'url', MAX_COMMAND_CHARS);
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new McpAgentToolError('invalid_arguments', 'url must be a valid http(s) URL.'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new McpAgentToolError('invalid_arguments', 'url must be an http(s) URL without embedded credentials.');
    }
  }
  let env: Record<string, string> | undefined;
  if (input.env !== undefined) {
    const rawEnv = record(input.env, 'env');
    if (Object.keys(rawEnv).length > MAX_ENV_KEYS) {
      throw new McpAgentToolError('invalid_arguments', `env may contain at most ${MAX_ENV_KEYS} keys.`);
    }
    env = {};
    for (const [key, value] of Object.entries(rawEnv)) {
      if (!ENV_KEY_RE.test(key) || typeof value !== 'string' || value.length > MAX_ENV_VALUE_CHARS) {
        throw new McpAgentToolError('invalid_arguments', `env keys must be identifiers and values strings of at most ${MAX_ENV_VALUE_CHARS} characters.`);
      }
      env[key] = value;
    }
  }
  const parsed: McpServerInput = {
    name,
    transport,
    ...(command !== undefined ? { command } : {}),
    ...(args !== undefined ? { args } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(env !== undefined ? { env } : {}),
  };
  try { validateMcpServerInput(parsed); }
  catch (error) {
    throw new McpAgentToolError('invalid_arguments', error instanceof Error ? error.message : 'Invalid MCP server arguments.');
  }
  return parsed;
}

export function parseMcpAgentArguments(tool: string, raw: unknown): McpAgentArguments {
  if (!MCP_AGENT_TOOL_NAMES.has(tool as McpAgentToolName)) {
    throw new McpAgentToolError('invalid_arguments', 'Unknown MCP management tool.');
  }
  if (tool === 'mcp_list') {
    const input = record(raw);
    exactKeys(input, ['refresh']);
    if (input.refresh !== undefined && typeof input.refresh !== 'boolean') {
      throw new McpAgentToolError('invalid_arguments', 'refresh must be a boolean.');
    }
    return input.refresh === undefined ? {} : { refresh: input.refresh };
  }
  if (tool === 'mcp_add') return parseAddArguments(raw);
  if (tool === 'mcp_remove') {
    const input = record(raw);
    exactKeys(input, ['name']);
    const name = boundedString(input.name, 'name', MAX_NAME_CHARS);
    if (!EXISTING_NAME_RE.test(name)) throw new McpAgentToolError('invalid_arguments', 'Invalid server name.');
    return { name };
  }
  return parsePendingArguments(raw);
}

export type RedactedMcpServer = Pick<McpServer,
  'name' | 'transport' | 'status' | 'provider' | 'removable'>
  & Partial<Pick<McpServer, 'command' | 'url' | 'pluginId' | 'managedBy'>>;

export function redactMcpServer(server: McpServer | (McpServer & Record<string, unknown>)): RedactedMcpServer {
  return {
    name: server.name,
    transport: server.transport,
    ...(typeof server.command === 'string' ? { command: server.command } : {}),
    ...(typeof server.url === 'string' ? { url: server.url } : {}),
    status: server.status,
    provider: server.provider,
    removable: server.removable,
    ...(typeof server.pluginId === 'string' ? { pluginId: server.pluginId } : {}),
    ...(server.managedBy === 'claude.ai' ? { managedBy: server.managedBy } : {}),
  };
}

export type McpPendingChange =
  | { op: 'add'; input: McpServerInput }
  | { op: 'remove'; name: string };

export interface McpChangeSummary {
  title: string;
  target: string;
  targetKind: 'command' | 'url' | 'server';
  env: Array<{ key: string; value: '••••' }>;
  scope: string;
}

function quoteCommandToken(value: string): string {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : JSON.stringify(value);
}

function providerLabel(provider: EngineKind): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'meta') return 'Meta';
  if (provider === 'local') return 'Local';
  if (provider === 'antigravity') return 'Antigravity';
  if (provider === 'grok') return 'Grok';
  return 'Kimi';
}

export function createMcpChangeSummary(provider: EngineKind, change: McpPendingChange, runtime?: 'muse'): McpChangeSummary {
  const label = runtime === 'muse' ? 'Muse' : providerLabel(provider);
  if (change.op === 'remove') {
    return {
      title: `Remove MCP server "${change.name}"?`,
      target: change.name,
      targetKind: 'server',
      env: [],
      scope: `This change applies to every ${label} chat, not only this one.`,
    };
  }
  const input = change.input;
  const target = input.transport === 'stdio'
    ? [input.command!, ...(input.args ?? [])].map(quoteCommandToken).join(' ')
    : input.url!;
  return {
    title: `Add MCP server "${input.name}"?`,
    target,
    targetKind: input.transport === 'stdio' ? 'command' : 'url',
    env: Object.keys(input.env ?? {}).sort().map((key) => ({ key, value: '••••' as const })),
    scope: `This change applies to every ${label} chat, not only this one.`,
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => [key, canonical(entry)]));
}

export function mcpChangeHash(change: McpPendingChange): string {
  return createHash('sha256').update(JSON.stringify(canonical(change))).digest('hex');
}

export interface PendingMcpChange {
  id: string;
  provider: EngineKind;
  runtime?: 'muse';
  sessionId: string;
  change: McpPendingChange;
  hash: string;
  createdAt: number;
  expiresAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexPendingMcpChanges: Map<string, PendingMcpChange> | undefined;
}
const pendingChanges = globalThis.__cortexPendingMcpChanges ??= new Map<string, PendingMcpChange>();

function discardExpired(now: number): void {
  for (const [id, pending] of pendingChanges) if (pending.expiresAt <= now) pendingChanges.delete(id);
}

export function preparePendingMcpChange(
  input: { provider: EngineKind; sessionId: string; change: McpPendingChange; runtime?: 'muse' },
  now = Date.now(),
): PendingMcpChange {
  discardExpired(now);
  const hash = mcpChangeHash(input.change);
  for (const pending of pendingChanges.values()) {
    if (pending.sessionId === input.sessionId && pending.provider === input.provider && pending.runtime === input.runtime && pending.hash === hash) return pending;
  }
  // A changed request from the same chat supersedes every older interpretation.
  for (const [id, pending] of pendingChanges) if (pending.sessionId === input.sessionId) pendingChanges.delete(id);
  const pending: PendingMcpChange = {
    id: `mcp_pending_${randomUUID().replaceAll('-', '')}`,
    provider: input.provider,
    runtime: input.runtime,
    sessionId: input.sessionId,
    change: input.change,
    hash,
    createdAt: now,
    expiresAt: now + PENDING_TTL_MS,
  };
  pendingChanges.set(pending.id, pending);
  return pending;
}

function ownedPending(pendingId: string, sessionId: string, provider: EngineKind, now: number): PendingMcpChange {
  const pending = pendingChanges.get(pendingId);
  if (!pending || pending.sessionId !== sessionId || pending.provider !== provider) {
    throw new McpAgentToolError('pending_not_found', 'The pending MCP change was not found for this session.', 404);
  }
  if (pending.expiresAt <= now) {
    pendingChanges.delete(pendingId);
    throw new McpAgentToolError('pending_expired', 'The pending MCP change expired. Start the request again.', 410);
  }
  if (pending.hash !== mcpChangeHash(pending.change)) {
    pendingChanges.delete(pendingId);
    throw new McpAgentToolError('pending_changed', 'The pending MCP change no longer matches its original input.', 409);
  }
  return pending;
}

export function claimPendingMcpChangeForCard(
  pendingId: string,
  sessionId: string,
  provider: EngineKind,
  now = Date.now(),
): PendingMcpChange {
  const pending = ownedPending(pendingId, sessionId, provider, now);
  pendingChanges.delete(pendingId);
  return pending;
}

export function claimPendingMcpChangeForChat(input: {
  pendingId: string;
  sessionId: string;
  provider: EngineKind;
  turnStartedAt: number;
  initiatedByUser: boolean;
  now?: number;
}): PendingMcpChange {
  const pending = ownedPending(input.pendingId, input.sessionId, input.provider, input.now ?? Date.now());
  if (!input.initiatedByUser || input.turnStartedAt <= pending.createdAt) {
    throw new McpAgentToolError(
      'confirmation_user_turn_required',
      'Confirm only from a new user message sent after the pending MCP change was created.',
      409,
    );
  }
  pendingChanges.delete(input.pendingId);
  return pending;
}

export function cancelPendingMcpChange(
  pendingId: string,
  sessionId: string,
  provider: EngineKind,
  now = Date.now(),
): boolean {
  const pending = pendingChanges.get(pendingId);
  if (!pending || pending.sessionId !== sessionId || pending.provider !== provider || pending.expiresAt <= now) {
    if (pending?.expiresAt && pending.expiresAt <= now) pendingChanges.delete(pendingId);
    return false;
  }
  pendingChanges.delete(pendingId);
  return true;
}

export function redactMcpCliError(error: unknown, secrets: readonly string[] = []): Error {
  let message = error instanceof Error ? error.message : 'The provider MCP command failed.';
  for (const secret of secrets.filter(Boolean).sort((left, right) => right.length - left.length)) {
    message = message.replaceAll(secret, '••••');
  }
  return new Error(message);
}

export function mcpAvailabilityNote(provider: EngineKind, runtime?: 'muse'): string {
  if (runtime === 'muse') return 'Saved in Muse native user settings. Open a new chat to load the change; Cortex refreshes the warm host when its MCP settings change.';
  if (provider === 'antigravity') return 'Saved in the persistent Antigravity configuration. The active turn keeps its temporary runtime; the next message or a new chat loads the change.';
  if (provider === 'claude') {
    return 'The server is available from your next message because Claude starts a new CLI turn process. Cortex did not restart the current turn.';
  }
  return 'The server is available in a new chat after the Codex app-server reloads or restarts its configuration. Cortex did not restart the app-server.';
}

export interface McpAgentBackend {
  list(provider: EngineKind, options?: { refresh?: boolean; runtime?: 'muse' }): Promise<McpServer[]>;
  add(provider: EngineKind, input: McpServerInput, runtime?: 'muse'): void;
  remove(provider: EngineKind, name: string, runtime?: 'muse'): void;
}

const productionBackend: McpAgentBackend = {
  list: async (provider, options) => options?.runtime === 'muse' ? listNativeAgentMcps('muse')
    : provider === 'antigravity' ? listNativeAgentMcps('antigravity') : listMcpServers(provider, options),
  add: (provider, input, runtime) => runtime === 'muse' ? changeNativeAgentMcp('muse', { add: input })
    : provider === 'antigravity' ? changeNativeAgentMcp('antigravity', { add: input }) : addMcpServer(provider, input),
  remove: (provider, name, runtime) => runtime === 'muse' ? changeNativeAgentMcp('muse', { remove: name })
    : provider === 'antigravity' ? changeNativeAgentMcp('antigravity', { remove: name }) : removeMcpServer(provider, name),
};
let backend: McpAgentBackend = productionBackend;

export function mcpAgentBackend(): McpAgentBackend {
  return backend;
}

/** Test-only seam: route E2E exercises real authority/approval/stdio wiring without touching user-global CLI config. */
export function setMcpAgentBackendForTests(value: McpAgentBackend): void {
  backend = value;
}

export function resetMcpAgentManagementForTests(): void {
  pendingChanges.clear();
  backend = productionBackend;
}
