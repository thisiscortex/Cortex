import { createHash, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import { ensureCallAssistantGrantApplied } from '@/lib/call-assistant/grant';
import { localConciergeFeatureFlags } from '@/lib/local-concierge/feature-flags';
import { parseLocalConciergeJson } from '@/lib/local-concierge/json';
import { parseMcpCampaignSpec } from '@/lib/local-concierge/schema';
import {
  consumeLocalConciergeMcpDirectCallIntent,
  resolveLocalConciergeMcpContactCallIntent,
  grantLocalConciergeMcpCampaign,
  isLocalConciergeProviderToolName,
  requireLocalConciergeMcpCampaign,
  requireLocalConciergeMcpTurnCapability,
  type LocalConciergeMcpTurnCapability,
} from '@/lib/local-concierge/mcp-authorization';
import { waitForLocalConciergeEvent } from '@/lib/local-concierge/events';
import type { CampaignOwner, UserIntentEvidence } from '@/lib/local-concierge/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_IDEMPOTENCY_RECORDS = 512;
const IDEMPOTENCY_TTL_MS = 10 * 60_000;
const REQUEST_ID = /^[\x21-\x7e]{1,128}$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REGISTRY_KEY = '__cortexLocalConciergeMcpIdempotency';
const BACKGROUND_STARTS_KEY = '__cortexLocalConciergeMcpBackgroundStarts';

interface RouteResult {
  status: number;
  payload: Record<string, unknown>;
}

interface IdempotencyRecord {
  expiresAt: number;
  value: Promise<RouteResult>;
}

interface BackgroundStartRecord {
  value: Promise<void>;
}

function idempotencyRegistry(): Map<string, IdempotencyRecord> {
  const root = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: Map<string, IdempotencyRecord>;
  };
  root[REGISTRY_KEY] ||= new Map<string, IdempotencyRecord>();
  return root[REGISTRY_KEY]!;
}

function backgroundStartRegistry(): Map<string, BackgroundStartRecord> {
  const root = globalThis as typeof globalThis & {
    [BACKGROUND_STARTS_KEY]?: Map<string, BackgroundStartRecord>;
  };
  root[BACKGROUND_STARTS_KEY] ||= new Map<string, BackgroundStartRecord>();
  return root[BACKGROUND_STARTS_KEY]!;
}

/**
 * Own the native call lifecycle in the host process, outside the stdio child's
 * bounded HTTP exchange. macOS development and explicitly enabled Windows
 * Phone Link automation run the native controller; Windows otherwise uses the
 * one-way Phone Link handoff.
 * The coordinator owns durable failure/recovery state; this catch is only the
 * final rejection sink and deliberately does not reflect private diagnostics.
 *
 * A request disconnect is not Stop. Never bind this task to Request.signal.
 */
function scheduleDirectCall(input: {
  coordinator: ReturnType<typeof localConciergeRuntime>['coordinator'];
  owner: CampaignOwner;
  campaignId: string;
}): void {
  const registry = backgroundStartRegistry();
  if (registry.has(input.campaignId)) return;
  const owner = Object.freeze({ ...input.owner });
  const useWindowsPhoneAutomation = process.platform === 'win32'
    && localConciergeFeatureFlags().windowsPhoneAutomation;
  const useWindowsPhoneLink = process.platform === 'win32'
    && localConciergeFeatureFlags().windowsPhoneLinkHandoff
    && !useWindowsPhoneAutomation;
  let value: Promise<void>;
  value = Promise.resolve()
    .then(() => useWindowsPhoneAutomation
      ? input.coordinator.startAutomatedDirectCall(owner, input.campaignId)
      : useWindowsPhoneLink
        ? input.coordinator.handoffToWindowsPhoneLink(owner, input.campaignId)
        : input.coordinator.startAutomatedDirectCall(owner, input.campaignId))
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      if (registry.get(input.campaignId)?.value === value) registry.delete(input.campaignId);
    });
  registry.set(input.campaignId, { value });
}

function publicError(code: string): string {
  switch (code) {
    case 'local_concierge_capability_invalid': return 'The Local Concierge turn capability is invalid or expired.';
    case 'local_concierge_campaign_not_allowed': return 'This campaign is not granted to the current Local Concierge turn.';
    case 'local_concierge_campaign_not_found': return 'The campaign was not found for this session.';
    case 'local_concierge_direct_call_renderer_only': return 'A direct-number target can be reviewed only in the Cortex renderer.';
    case 'local_concierge_direct_call_intent_unavailable': return 'No direct call is authorised for this turn. The same message must name Call Assistant, ask to call, and contain exactly one phone number.';
    case 'local_concierge_feature_disabled': return 'Local Concierge is not enabled for this operation on this machine.';
    case 'local_concierge_native_not_certified': return 'Physical Local Concierge dialing is not certified on this machine.';
    case 'local_concierge_desktop_required': return 'Local Concierge calls require the Cortex desktop controller.';
    case 'local_concierge_macos_handoff_unknown': return 'Cortex could not verify the macOS Phone call state. Check Phone before retrying.';
    case 'local_concierge_decision_requires_user_evidence': return 'A later explicit user decision is required for these exact terms.';
    case 'local_concierge_call_authority_requires_user_evidence': return 'A later explicit user approval is required before calling.';
    case 'local_concierge_request_too_large': return 'The Local Concierge MCP request is too large.';
    case 'local_concierge_response_too_large': return 'The Local Concierge response is too large.';
    case 'local_concierge_invalid_input': return 'The Local Concierge tool input is invalid.';
    default: return 'Local Concierge could not complete this request.';
  }
}

function errorStatus(code: string): number {
  if (code === 'local_concierge_capability_invalid' || code === 'local_concierge_campaign_not_allowed' || code === 'local_concierge_direct_call_renderer_only' || code === 'local_concierge_direct_call_intent_unavailable') return 403;
  if (code === 'local_concierge_campaign_not_found') return 404;
  if (code === 'local_concierge_feature_disabled' || code === 'local_concierge_native_not_certified' || code === 'local_concierge_desktop_required') return 503;
  if (code === 'local_concierge_campaign_busy' || code === 'local_concierge_wait_busy') return 409;
  if (code === 'local_concierge_request_too_large') return 413;
  if (/^(?:local_concierge_invalid_input|local_concierge_mcp_.*|local_concierge_.*_invalid|local_concierge_.*_not_ready|local_concierge_contact_window_closed|local_concierge_decision_requires_user_evidence|local_concierge_call_authority_requires_user_evidence)$/.test(code)) return 400;
  return 502;
}

function routeError(code: string, message?: string): never {
  throw Object.assign(new Error(message || publicError(code)), { code });
}

function ownerFor(capability: LocalConciergeMcpTurnCapability): CampaignOwner {
  return { provider: capability.provider, sessionId: capability.sessionId };
}

function campaignId(value: unknown): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) routeError('local_concierge_invalid_input');
  return value;
}

function authorityId(value: unknown): string {
  return campaignId(value);
}

/**
 * `decide_commit` is intentionally refused on this transport because a model
 * cannot provide the later user evidence.  It still needs a complete strict
 * schema check first: the private route is callable without the stdio sidecar,
 * so sidecar validation must never be the only boundary for a decision id or
 * choice.
 */
function commitDecision(value: unknown): 'approve' | 'decline' {
  if (value !== 'approve' && value !== 'decline') routeError('local_concierge_invalid_input');
  return value;
}

function exactBody(value: unknown): { tool: string; arguments: Record<string, unknown> } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) routeError('local_concierge_invalid_input');
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || !Object.prototype.hasOwnProperty.call(body, 'tool') || !Object.prototype.hasOwnProperty.call(body, 'arguments')
    || typeof body.tool !== 'string' || !isLocalConciergeProviderToolName(body.tool)
    || !body.arguments || typeof body.arguments !== 'object' || Array.isArray(body.arguments)) {
    routeError('local_concierge_invalid_input');
  }
  return { tool: body.tool, arguments: body.arguments as Record<string, unknown> };
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const bytes = Number(declared);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_REQUEST_BYTES) {
      routeError('local_concierge_request_too_large');
    }
  }
  if (!request.body) routeError('local_concierge_invalid_input');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel('Local Concierge request exceeds the body limit.').catch(() => undefined);
        routeError('local_concierge_request_too_large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return parseLocalConciergeJson(text, MAX_REQUEST_BYTES);
  } catch (cause) {
    if (typeof (cause as { code?: unknown })?.code === 'string') throw cause;
    routeError('local_concierge_invalid_input');
  } finally {
    reader.releaseLock();
  }
}

function exactArguments(value: Record<string, unknown>, keys: readonly string[], required = keys): Record<string, unknown> {
  for (const key of Object.keys(value)) if (!keys.includes(key)) routeError('local_concierge_invalid_input');
  for (const key of required) if (!Object.prototype.hasOwnProperty.call(value, key)) routeError('local_concierge_invalid_input');
  return value;
}

function requestId(request: Request): string {
  const value = request.headers.get('x-cortex-local-concierge-mcp-request-id') || '';
  if (!REQUEST_ID.test(value)) routeError('local_concierge_invalid_input');
  return value;
}

function inputNumber(value: unknown, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) routeError('local_concierge_invalid_input');
  return value as number;
}

function userEvidence(capability: LocalConciergeMcpTurnCapability): UserIntentEvidence {
  return {
    id: randomUUID(),
    campaignId: null,
    owner: ownerFor(capability),
    turnId: capability.turnId,
    messageDigest: capability.evidenceDigest,
    createdAt: new Date().toISOString(),
    explicitCallConsent: capability.explicitCallConsent,
  };
}

function scopedCampaign(capability: LocalConciergeMcpTurnCapability, origin: string, value: unknown): string {
  const id = campaignId(value);
  requireLocalConciergeMcpCampaign({ token: capability.token, origin, campaignId: id });
  return id;
}

/**
 * A direct user-supplied number is deliberately a renderer-only target. A
 * same-session provider turn may reattach it for safe read/Stop operations,
 * but must never turn that visibility into a model-mediated search, call
 * proposal, or dial authority. Keep this after capability scope so it cannot
 * become a cross-session campaign-existence oracle.
 */
function scopedMutableDiscoveryCampaign(
  capability: LocalConciergeMcpTurnCapability,
  origin: string,
  value: unknown,
): string {
  const id = scopedCampaign(capability, origin, value);
  const campaign = localConciergeRuntime().coordinator.get(ownerFor(capability), id);
  if (campaign.targetKind === 'direct_number') {
    routeError('local_concierge_direct_call_renderer_only');
  }
  return id;
}

/** A read/Stop can reattach a later same-session capability to a durable campaign. */
function attachOwnedCampaign(capability: LocalConciergeMcpTurnCapability, origin: string, value: unknown): string {
  const id = campaignId(value);
  const runtime = localConciergeRuntime();
  runtime.coordinator.get(ownerFor(capability), id);
  grantLocalConciergeMcpCampaign({ token: capability.token, origin, campaignId: id });
  return id;
}

async function dispatch(input: {
  capability: LocalConciergeMcpTurnCapability;
  origin: string;
  tool: string;
  arguments: Record<string, unknown>;
  signal: AbortSignal;
}): Promise<unknown> {
  const { capability, origin, tool, arguments: args, signal } = input;
  const runtime = localConciergeRuntime();
  const owner = ownerFor(capability);
  switch (tool) {
    case 'call_direct_number_from_user_message': {
      exactArguments(args, []);
      if (capability.sessionId.startsWith('draft:')) {
        routeError('local_concierge_capability_invalid', 'The Local Concierge turn has not adopted its canonical session yet.');
      }
      const contact = await resolveLocalConciergeMcpContactCallIntent({ token: capability.token, origin });
      if (contact && contact.status !== 'one') {
        return {
          start: { state: 'not_started' },
          reason: contact.status === 'many' ? 'contact_ambiguous' : 'contact_not_found',
          matches: contact.status === 'many' ? contact.matches : [],
        };
      }
      const intent = consumeLocalConciergeMcpDirectCallIntent({ token: capability.token, origin });
      const evidence = userEvidence(capability);
      const staged = runtime.coordinator.createDirectCallFromTurnEvidence({
        owner,
        phoneNumber: intent.phoneNumber,
        purpose: intent.purpose,
        intentEvidence: evidence,
      });
      // Grant scope immediately after creation so an idempotent provider retry
      // can read/Stop the exact campaign even if native setup later fails.
      grantLocalConciergeMcpCampaign({ token: capability.token, origin, campaignId: staged.id });
      const authorized = runtime.coordinator.authorizeDirectCallFromTurnEvidence({
        owner,
        campaignId: staged.id,
        intentEvidence: evidence,
      });
      scheduleDirectCall({ coordinator: runtime.coordinator, owner, campaignId: staged.id });
      return {
        campaign: authorized,
        cursor: Math.max(0, authorized.nextEventSequence - 1),
        start: { state: 'scheduled' },
      };
    }
    case 'create_campaign': {
      exactArguments(args, ['spec']);
      if (capability.sessionId.startsWith('draft:')) {
        routeError('local_concierge_capability_invalid', 'The Local Concierge turn has not adopted its canonical session yet.');
      }
      const snapshot = runtime.coordinator.createFromTurnEvidence({
        owner,
        spec: parseMcpCampaignSpec(args.spec),
        intentEvidence: userEvidence(capability),
      });
      grantLocalConciergeMcpCampaign({ token: capability.token, origin, campaignId: snapshot.id });
      return { campaign: snapshot };
    }
    case 'get_campaign': {
      exactArguments(args, ['campaignId']);
      const id = attachOwnedCampaign(capability, origin, args.campaignId);
      return { campaign: runtime.coordinator.get(owner, id) };
    }
    case 'search_candidates': {
      exactArguments(args, ['campaignId']);
      const id = scopedMutableDiscoveryCampaign(capability, origin, args.campaignId);
      return { campaign: await runtime.coordinator.search(owner, id, signal) };
    }
    case 'request_call_authority': {
      exactArguments(args, ['campaignId']);
      const id = scopedMutableDiscoveryCampaign(capability, origin, args.campaignId);
      return { campaign: runtime.coordinator.requestCallAuthority(owner, id) };
    }
    case 'start_campaign': {
      exactArguments(args, ['campaignId', 'authorityId']);
      const id = scopedMutableDiscoveryCampaign(capability, origin, args.campaignId);
      return { campaign: await runtime.coordinator.start(owner, id, authorityId(args.authorityId)) };
    }
    case 'get_commit_decision': {
      exactArguments(args, ['campaignId']);
      const id = attachOwnedCampaign(capability, origin, args.campaignId);
      return { campaign: runtime.coordinator.get(owner, id) };
    }
    case 'decide_commit': {
      exactArguments(args, ['campaignId', 'decisionId', 'decision']);
      const id = scopedCampaign(capability, origin, args.campaignId);
      authorityId(args.decisionId);
      commitDecision(args.decision);
      // Verify campaign ownership/scope before returning the explicit policy
      // error. The model cannot supply later user text or manufacture a
      // decision evidence record through this transport.
      runtime.coordinator.get(owner, id);
      routeError('local_concierge_decision_requires_user_evidence');
    }
    case 'stop_campaign': {
      exactArguments(args, ['campaignId']);
      const id = attachOwnedCampaign(capability, origin, args.campaignId);
      return { campaign: await runtime.coordinator.stop(owner, id) };
    }
    case 'wait_for_campaign': {
      exactArguments(args, ['campaignId', 'cursor', 'timeoutMs'], ['campaignId']);
      const id = attachOwnedCampaign(capability, origin, args.campaignId);
      const cursor = args.cursor === undefined ? 0 : inputNumber(args.cursor, 0, Number.MAX_SAFE_INTEGER);
      const timeoutMs = args.timeoutMs === undefined ? 10_000 : inputNumber(args.timeoutMs, 100, 25_000);
      const existing = runtime.coordinator.readEvents(owner, id, cursor);
      if (!existing.length) await waitForLocalConciergeEvent({ campaignId: id, afterSequence: cursor, timeoutMs, signal });
      const events = runtime.coordinator.readEvents(owner, id, cursor);
      const campaign = runtime.coordinator.get(owner, id);
      return {
        campaign,
        events,
        cursor: events.length ? events.at(-1)!.sequence : cursor,
      };
    }
    default:
      return routeError('local_concierge_invalid_input');
  }
}

function boundedResult(result: unknown): RouteResult {
  const payload: Record<string, unknown> = { ok: true, result };
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > MAX_RESPONSE_BYTES) {
    return { status: 502, payload: { ok: false, error: publicError('local_concierge_response_too_large'), code: 'local_concierge_response_too_large' } };
  }
  return { status: 200, payload };
}

function failure(cause: unknown): RouteResult {
  const code = typeof (cause as { code?: unknown })?.code === 'string'
    ? (cause as { code: string }).code
    : 'local_concierge_bridge_failed';
  return { status: errorStatus(code), payload: { ok: false, error: publicError(code), code } };
}

function idempotencyKey(capability: LocalConciergeMcpTurnCapability, id: string, tool: string): string {
  return createHash('sha256').update(capability.token).update('\u0000').update(id).update('\u0000').update(tool).digest('hex');
}

function runIdempotent(key: string, action: () => Promise<RouteResult>): Promise<RouteResult> {
  const now = Date.now();
  const registry = idempotencyRegistry();
  for (const [entryKey, record] of registry) if (record.expiresAt <= now) registry.delete(entryKey);
  const prior = registry.get(key);
  if (prior) return prior.value;
  const value = action();
  registry.set(key, { expiresAt: now + IDEMPOTENCY_TTL_MS, value });
  if (registry.size > MAX_IDEMPOTENCY_RECORDS) {
    const oldest = [...registry.entries()].sort((left, right) => left[1].expiresAt - right[1].expiresAt)
      .slice(0, registry.size - MAX_IDEMPOTENCY_RECORDS);
    for (const [entryKey] of oldest) registry.delete(entryKey);
  }
  return value;
}

export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  const token = request.headers.get('x-cortex-local-concierge-token') || '';
  let capability: LocalConciergeMcpTurnCapability;
  try {
    // Do not consume hostile request bytes until the opaque process-local cap
    // and its exact loopback origin are verified.
    capability = requireLocalConciergeMcpTurnCapability({ token, origin });
  } catch (cause) {
    const result = failure(cause);
    return NextResponse.json(result.payload, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    ensureCallAssistantGrantApplied();
    if (!localConciergeFeatureFlags().mcp) routeError('local_concierge_feature_disabled');
    const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (contentType !== 'application/json') {
      return NextResponse.json({ ok: false, error: 'Expected application/json.', code: 'local_concierge_invalid_input' }, { status: 415, headers: { 'Cache-Control': 'no-store' } });
    }
    const id = requestId(request);
    const body = exactBody(await readBoundedJson(request));
    const result = await runIdempotent(
      idempotencyKey(capability, id, body.tool),
      async () => {
        try {
          return boundedResult(await dispatch({
            capability,
            origin,
            tool: body.tool,
            arguments: body.arguments,
            signal: request.signal,
          }));
        } catch (cause) {
          return failure(cause);
        }
      },
    );
    return NextResponse.json(result.payload, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (cause) {
    const result = failure(cause);
    return NextResponse.json(result.payload, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  }
}
