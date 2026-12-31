import fs from 'node:fs';
import path from 'node:path';
import { scrubReportingEnvironment } from '@/lib/observability/environment';
import { findNodeBin, SCRIPTS_DIR } from '@/lib/paths';
import {
  LOCAL_CONCIERGE_MCP_SURFACE,
  requireLocalConciergeMcpTurnCapability,
  type LocalConciergeMcpTurnCapability,
} from './mcp-authorization';
import { actionLogEnv } from '../action-log';

export const LOCAL_CONCIERGE_MCP_NAME = 'local_concierge';

/**
 * Host-only Local Concierge values must not leak through a provider process
 * into arbitrary shell commands or MCP children. The sole exception is the
 * fixed `local_concierge` sidecar below, whose three-value environment is
 * constructed explicitly from a live turn capability.
 *
 * Keep the namespace prefixes here as well as the named secrets: feature
 * flags are resolved by Cortex before a provider is started, so providers do
 * not need any Local Concierge ambient environment. This also makes a future
 * private Local Concierge variable fail closed by default.
 */
export const LOCAL_CONCIERGE_PROVIDER_SECRET_ENV_KEYS = [
  'CORTEX_GOOGLE_PLACES_API_KEY',
  'CORTEX_LOCAL_CONCIERGE_PHONE_HASH_SALT',
  'ELECTRON_LOCAL_CONCIERGE_HOST_URL',
  'ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN',
] as const;

const LOCAL_CONCIERGE_PROVIDER_PRIVATE_ENV_PREFIXES = [
  'CORTEX_LOCAL_CONCIERGE_',
  'ELECTRON_LOCAL_CONCIERGE_',
  // Native App Store confirmation is a host-only capability as well.
  'ELECTRON_APP_APPROVAL_',
  'ELECTRON_CLAUDE_DESKTOP_',
  'ELECTRON_SESSION_OPEN_',
  'ELECTRON_CHAT_LOCK_',
  'ELECTRON_TASK_NOTIFICATION_',
] as const;

/** Remove Local Concierge host/private values before spawning a provider. */
export function scrubLocalConciergeProviderEnvironment<T extends Record<string, string | undefined>>(env: T): T {
  scrubReportingEnvironment(env);
  const blocked = new Set(LOCAL_CONCIERGE_PROVIDER_SECRET_ENV_KEYS.map((key) => key.toUpperCase()));
  for (const key of Object.keys(env)) {
    const normalized = key.toUpperCase();
    if (
      blocked.has(normalized)
      || LOCAL_CONCIERGE_PROVIDER_PRIVATE_ENV_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    ) {
      delete env[key];
    }
  }
  return env;
}

/**
 * Remove the active opaque bearer from Cortex-owned stream/log payloads before
 * they leave a session route. The provider is not told this value in prompt
 * prose, schemas, or results; this is a defense-in-depth guard for a provider
 * diagnostic that echoes its private launch metadata back to Cortex.
 */
export function redactLocalConciergeMcpToken<T>(value: T, token: string | null | undefined): T {
  if (!token) return value;
  const seen = new WeakMap<object, unknown>();
  const redact = (candidate: unknown): unknown => {
    if (typeof candidate === 'string') return candidate.split(token).join('[REDACTED]');
    if (Array.isArray(candidate)) return candidate.map(redact);
    if (!candidate || typeof candidate !== 'object') return candidate;
    const prototype = Object.getPrototypeOf(candidate);
    if (prototype !== Object.prototype && prototype !== null) return candidate;
    const prior = seen.get(candidate);
    if (prior !== undefined) return prior;
    const next: Record<string, unknown> = {};
    seen.set(candidate, next);
    for (const [key, nested] of Object.entries(candidate as Record<string, unknown>)) next[key] = redact(nested);
    return next;
  };
  return redact(value) as T;
}

/**
 * This guidance is intentionally about the bounded workflow only. The route
 * and coordinator, not this text, enforce all authority and call policy.
 */
export const LOCAL_CONCIERGE_PROVIDER_SYSTEM_PROMPT = [
  'Use the Local Concierge tools only for a user-requested calling workflow. They are unavailable outside an ordinary durable Cortex turn.',
  // CallBot (lib/callbot-mcp.ts) can place the same call, so the user picks.
  'Two calling apps may be installed. If tools from the callbot MCP server are also available and the user has not said which app to call with, in this message or earlier in this conversation, place no call with either: ask whether to use CallBot or Call Assistant, then wait. This comes before the direct-call rule below. After they answer CallBot, use the callbot call tool: it takes no purpose, because CallBot\'s agent soul sets what to talk about, so never ask for one (the purpose rules below are Call Assistant\'s). If they did give something specific to ask, tell them it is not in the call unless the agent soul says so, and offer to set the soul first. Naming Call Assistant is that choice. After they answer Call Assistant, the direct-call tool reads only the current message, so ask them to send one message that names Call Assistant with the number and what to ask, then place it without asking which app again.',
  'A direct call is allowed only when the current user message names Call Assistant, asks to call, and contains one phone number or one contact name. When it does, call call_direct_number_from_user_message with no arguments at once. Any wording and language works; do not ask the user to rephrase, confirm again, or supply a purpose. The host alone reads the number or name and the request from the real user message, and looks a name up in Contacts. Only when it answers not_started, show the returned matches (or say none was found) and ask for the number.',
  'When the user asks to call a number without naming Call Assistant, do not call. Say once, in their language, that they need to mention Call Assistant in the same message as the number, for example "Dùng Call Assistant gọi +84901234567 hỏi mấy giờ mở cửa".',
  'If the direct-call result has start.state "scheduled", the host accepted its one-message authority and scheduled its private native lifecycle. That scheduled response is not connection proof: immediately use its campaign id and cursor with wait_for_campaign, then repeat with each returned cursor until the campaign reaches a bounded result. If the tool rejects the request, no call or native dial was scheduled: tell them once that one message must name Call Assistant and contain exactly one phone number. Do not attempt to approve, start, or resubmit it through MCP.',
  'Create a campaign before searching. Read the returned campaign state before requesting call authority, starting, or reporting progress.',
  'Search results are discovery information, not live availability. Never invent a phone number, candidate, price, booking term, authority id, or confirmation.',
  'Requesting call authority only parks the exact proposal; it cannot approve calls by itself. Start only with the returned authority id after the host accepts it.',
  'Do not claim a reservation is confirmed unless the campaign reports confirmed evidence. Changed price, deposit, cancellation, or other material terms require the host’s explicit later decision.',
  'Use wait_for_campaign with only its returned cursor for bounded progress; do not send timeoutMs. stop_campaign is idempotent and should be used when the user asks to stop.',
].join('\n');

export interface LocalConciergeMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  /** Deliberately contains only the private concierge bridge capability. */
  env: Record<string, string>;
}

/**
 * Construct a fixed stdio child specification. The child receives no Places
 * credential, phone number, campaign allow-list, provider config, filesystem
 * path, native-control secret, or speech/audio capability. Its opaque token is
 * sufficient for the host route to recover the server-owned scoped record.
 */
export function localConciergeMcpSpawnSpec(
  capability: LocalConciergeMcpTurnCapability | null | undefined,
  /** A Codex session process's scoped lease: the child resolves the turn's token per call. */
  lease?: string,
): LocalConciergeMcpSpawnSpec | null {
  if (!capability || capability.surface !== LOCAL_CONCIERGE_MCP_SURFACE) return null;

  // A fabricated object must not become a child-process capability merely
  // because it has token-looking fields. This also rejects an expired/revoked
  // record immediately before provider configuration is produced.
  try {
    requireLocalConciergeMcpTurnCapability({
      token: capability.token,
      provider: capability.provider,
      sessionId: capability.sessionId,
      turnId: capability.turnId,
      origin: capability.origin,
      evidenceDigest: capability.evidenceDigest,
      surface: capability.surface,
    });
  } catch {
    return null;
  }

  const serverPath = path.join(SCRIPTS_DIR, 'local-concierge-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }
  return {
    nodeBin,
    serverPath,
    env: {
      // Electron's packaged executable runs scripts as Electron unless this is
      // set. It is runtime plumbing, not authority passed to the provider.
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CORTEX_LOCAL_CONCIERGE_MCP_ORIGIN: capability.origin,
      ...(lease ? { CORTEX_LOCAL_CONCIERGE_MCP_LEASE: lease } : { CORTEX_LOCAL_CONCIERGE_MCP_TOKEN: capability.token }),
    },
  };
}

/** Codex/Local/Meta app-server TOML fragments for the fixed child process. */
export function codexLocalConciergeMcpArgs(spec: LocalConciergeMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${LOCAL_CONCIERGE_MCP_NAME}.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.${LOCAL_CONCIERGE_MCP_NAME}.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.${LOCAL_CONCIERGE_MCP_NAME}.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}
