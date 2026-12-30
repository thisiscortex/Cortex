import type { EngineKind } from '@/lib/engines/types';
import { ensureCallAssistantGrantApplied } from '@/lib/call-assistant/grant';
import { localConciergeFeatureFlags } from './feature-flags';
import { macosContinuityCapabilityKeyFromEnvironment } from './macos-continuity-capability';
import { localConciergeNativeHostAvailable } from './native-bridge';
import { parseLocalConciergeJson } from './json';
import type { CampaignOwner } from './types';

/**
 * Browser-only route boundary for the retained internal Concierge bridge.
 * These routes have no cookie/session authentication: their safety model is a
 * Cortex renderer loaded from the exact loopback origin. Keep this separate
 * from MCP capabilities and generic approval mechanisms.
 */
export const LOCAL_CONCIERGE_RENDERER_HEADER = 'x-cortex-local-concierge-ui';

const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
// Direct numbers must already be canonical international targets. The browser
// route neither guesses a country code nor normalizes punctuation: doing so
// could silently change the number a user meant to review.
const DIRECT_PHONE_NUMBER = /^\+[1-9][0-9]{7,14}$/;
const DIRECT_CALL_PURPOSE_UNSAFE = /[\p{Cc}\p{Cf}]/u;
// Match the durable owner grammar exactly. A route must not accept an owner
// spelling that campaign persistence would never recognize.
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,511}$/;
const ENGINE_KINDS: readonly EngineKind[] = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'];
const PUBLIC_ERROR_CODES = new Set([
  'local_concierge_renderer_forbidden',
  'local_concierge_renderer_not_enabled',
  'local_concierge_renderer_invalid_input',
  'local_concierge_renderer_request_too_large',
  'local_concierge_renderer_content_type_required',
  'local_concierge_renderer_response_too_large',
  'local_concierge_renderer_discovery_unavailable',
  'local_concierge_direct_call_not_enabled',
  'local_concierge_direct_call_invalid_input',
  'local_concierge_direct_call_target_unavailable',
  'local_concierge_macos_handoff_not_enabled',
  'local_concierge_macos_handoff_not_ready',
  'local_concierge_macos_handoff_unavailable',
  'local_concierge_macos_handoff_unknown',
  'local_concierge_phone_link_handoff_not_enabled',
  'local_concierge_phone_link_handoff_not_ready',
  'local_concierge_phone_link_handoff_unavailable',
  'local_concierge_phone_link_handoff_unknown',
  'local_concierge_business_realtime_not_enabled',
  'local_concierge_business_realtime_not_ready',
  'local_concierge_business_realtime_unavailable',
  'local_concierge_business_realtime_busy',
  'local_concierge_business_realtime_start_failed',
  'local_concierge_business_realtime_stop_unverified',
  'local_concierge_inbound_not_enabled',
  'local_concierge_inbound_unavailable',
  'local_concierge_inbound_busy',
  'local_concierge_renderer_internal',
  'local_concierge_campaign_not_found',
  'local_concierge_feature_disabled',
  'local_concierge_places_unavailable',
  'local_concierge_search_not_ready',
  'local_concierge_authority_not_ready',
  'local_concierge_authority_no_candidates',
  'local_concierge_call_authority_invalid',
  'local_concierge_terminal_transition',
  'local_concierge_campaign_busy',
  'local_concierge_windows_inbound_unavailable',
]);

export class LocalConciergeRendererRouteError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'LocalConciergeRendererRouteError';
  }
}

function routeError(code: string): never {
  throw new LocalConciergeRendererRouteError(code);
}

function isLoopbackOrigin(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return url.protocol === 'http:'
    && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1');
}

function loopbackOriginFromHostHeader(host: string | null): string | null {
  if (!host) return null;
  const normalized = host.trim().toLowerCase();
  const isLoopback = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(normalized)
    || /^\[::1\](?::\d+)?$/.test(normalized);
  if (!isLoopback) return null;
  try {
    return new URL(`http://${normalized}`).origin;
  } catch {
    return null;
  }
}

/**
 * The origin the renderer actually runs on, for grants it must match exactly.
 * Next rewrites 127.0.0.1 to localhost in `request.url`, while the packaged
 * window is loaded from 127.0.0.1. Call only after a mutation guard has
 * validated the Origin header.
 */
export function localConciergeRendererOrigin(request: Request): string {
  return request.headers.get('origin') ?? new URL(request.url).origin;
}

function sameLoopbackOrigin(value: string, expected: string): boolean {
  try {
    const origin = new URL(value);
    const expectedOrigin = new URL(expected);
    // `Origin` is a serialized origin, not a URL. Accept the loopback aliases
    // that Electron/Next can use for the same local server, but still require
    // http, the same port, no paths/credentials, and a loopback host on both
    // sides. This does not broaden the boundary to arbitrary same-origin URLs.
    const loopbackHost = (url: URL): boolean => {
      const host = url.hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
    };
    return isLoopbackOrigin(origin)
      && isLoopbackOrigin(expectedOrigin)
      && loopbackHost(origin)
      && loopbackHost(expectedOrigin)
      && value === origin.origin
      && expected === expectedOrigin.origin
      && origin.protocol === expectedOrigin.protocol
      && origin.port === expectedOrigin.port;
  } catch {
    return false;
  }
}

/**
 * Verify the request before any body is read. The custom header makes the
 * request non-simple, the raw Host and route URL rule out DNS rebinding, and
 * mutations additionally require the exact renderer Origin.
 */
export function requireLocalConciergeRendererRequest(request: Request, input: { mutation: boolean }): URL {
  if (request.headers.get(LOCAL_CONCIERGE_RENDERER_HEADER) !== '1') {
    routeError('local_concierge_renderer_forbidden');
  }
  const hostOrigin = loopbackOriginFromHostHeader(request.headers.get('host'));
  if (!hostOrigin) routeError('local_concierge_renderer_forbidden');
  let routeUrl: URL;
  try {
    routeUrl = new URL(request.url);
  } catch {
    routeError('local_concierge_renderer_forbidden');
  }
  if (!isLoopbackOrigin(routeUrl)
    || routeUrl.username
    || routeUrl.password
    || !sameLoopbackOrigin(routeUrl.origin, hostOrigin)) {
    routeError('local_concierge_renderer_forbidden');
  }
  const origin = request.headers.get('origin');
  if (input.mutation && !origin) routeError('local_concierge_renderer_forbidden');
  if (origin && !sameLoopbackOrigin(origin, hostOrigin)) {
    routeError('local_concierge_renderer_forbidden');
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    routeError('local_concierge_renderer_forbidden');
  }
  // An installed Call Assistant grants the non-dialing flags, so honour it here
  // rather than only on the next Cortex start.
  ensureCallAssistantGrantApplied();
  if (!localConciergeFeatureFlags().ui) routeError('local_concierge_renderer_not_enabled');
  return routeUrl;
}

/** Exact-origin desktop boundary for Windows inbound, independent of outbound campaign flags. */
export function requireWindowsInboundRendererRequest(request: Request, input: { mutation: boolean }): URL {
  if (request.headers.get(LOCAL_CONCIERGE_RENDERER_HEADER) !== '1') routeError('local_concierge_renderer_forbidden');
  const hostOrigin = loopbackOriginFromHostHeader(request.headers.get('host'));
  let routeUrl: URL;
  try { routeUrl = new URL(request.url); } catch { routeError('local_concierge_renderer_forbidden'); }
  if (!hostOrigin || !isLoopbackOrigin(routeUrl!) || !sameLoopbackOrigin(routeUrl!.origin, hostOrigin)) {
    routeError('local_concierge_renderer_forbidden');
  }
  const origin = request.headers.get('origin');
  if ((input.mutation && !origin) || (origin && !sameLoopbackOrigin(origin, hostOrigin))) {
    routeError('local_concierge_renderer_forbidden');
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') routeError('local_concierge_renderer_forbidden');
  if (!localConciergeNativeHostAvailable()) routeError('local_concierge_windows_inbound_unavailable');
  return routeUrl!;
}

/**
 * Direct-number staging has its own root-gated opt-in. The internal renderer
 * bridge or a Places-search flag must never make a supplied phone number an
 * accepted target on its own. Call this before reading a request body.
 */
export function requireLocalConciergeDirectCallRendererRequest(
  request: Request,
  input: { mutation: boolean },
): URL {
  const routeUrl = requireLocalConciergeRendererRequest(request, input);
  if (!localConciergeFeatureFlags().directCall) {
    routeError('local_concierge_direct_call_not_enabled');
  }
  return routeUrl;
}

/**
 * The final macOS Phone action is a stricter direct-number renderer surface.
 * Validate all flags and the Electron-owned launch configuration before a
 * route reads JSON or resolves a campaign. A browser cannot manufacture the
 * private host URL, token, or target-sealing key.
 */
export function requireLocalConciergeMacosHandoffRendererRequest(
  request: Request,
  input: { mutation: boolean },
): URL {
  const routeUrl = requireLocalConciergeDirectCallRendererRequest(request, input);
  if (!localConciergeFeatureFlags().macosContinuityHandoff) {
    routeError('local_concierge_macos_handoff_not_enabled');
  }
  if (!localConciergeNativeHostAvailable()) {
    routeError('local_concierge_macos_handoff_unavailable');
  }
  try {
    // Treat a missing/malformed target-sealing key as desktop absence before
    // body parsing. The browser cannot supply or observe this private key.
    macosContinuityCapabilityKeyFromEnvironment();
  } catch {
    routeError('local_concierge_macos_handoff_unavailable');
  }
  return routeUrl;
}

/** Windows Phone Link has the same one-way, final-click handoff boundary. */
export function requireLocalConciergeWindowsPhoneLinkRendererRequest(
  request: Request,
  input: { mutation: boolean },
): URL {
  const routeUrl = requireLocalConciergeDirectCallRendererRequest(request, input);
  if (!localConciergeFeatureFlags().windowsPhoneLinkHandoff) {
    routeError('local_concierge_phone_link_handoff_not_enabled');
  }
  if (!localConciergeNativeHostAvailable()) {
    routeError('local_concierge_phone_link_handoff_unavailable');
  }
  try {
    macosContinuityCapabilityKeyFromEnvironment();
  } catch {
    routeError('local_concierge_phone_link_handoff_unavailable');
  }
  return routeUrl;
}

/**
 * Starting AI call media is stricter than the manual Phone handoff: it keeps
 * the exact direct-number, platform-specific Phone host, and private sealing
 * gates, then adds a separate business-Realtime opt-in. This runs before a
 * body is read.
 */
export function requireLocalConciergeBusinessRealtimeRendererRequest(
  request: Request,
  input: { mutation: boolean },
): URL {
  const flags = localConciergeFeatureFlags();
  const routeUrl = flags.windowsPhoneLinkHandoff
    ? requireLocalConciergeWindowsPhoneLinkRendererRequest(request, input)
    : requireLocalConciergeMacosHandoffRendererRequest(request, input);
  if (!localConciergeFeatureFlags().businessCallRealtime) {
    routeError('local_concierge_business_realtime_not_enabled');
  }
  return routeUrl;
}

/**
 * Inbound answering is a separate, deliberately narrower renderer surface.
 * It never accepts an owner, target, prompt, device, or caller identity.
 */
export function requireLocalConciergeInboundRendererRequest(
  request: Request,
  input: { mutation: boolean },
): URL {
  const routeUrl = requireLocalConciergeRendererRequest(request, input);
  if (!localConciergeFeatureFlags().inboundCallAssistant) {
    routeError('local_concierge_inbound_not_enabled');
  }
  if (!localConciergeNativeHostAvailable()) {
    routeError('local_concierge_inbound_unavailable');
  }
  return routeUrl;
}

/**
 * A user must always be able to relinquish already-started Cortex media. This
 * retains the exact loopback/header/Origin boundary but intentionally does
 * not require a feature flag that may have been switched off after startup.
 * The coordinator still verifies the exact owner/direct-handoff attempt.
 */
export function requireLocalConciergeBusinessRealtimeTakeoverRendererRequest(
  request: Request,
  input: { mutation: boolean },
): URL {
  return requireLocalConciergeRendererRequest(request, input);
}

/** Parse only one exact owner query, rejecting ambiguous/extra parameters. */
export function rendererOwnerFromUrl(url: URL, additionalAllowedQueryKeys: readonly string[] = []): CampaignOwner {
  const allowed = new Set(['provider', 'sessionId', ...additionalAllowedQueryKeys]);
  for (const [key] of url.searchParams) if (!allowed.has(key)) routeError('local_concierge_renderer_invalid_input');
  const providers = url.searchParams.getAll('provider');
  const sessionIds = url.searchParams.getAll('sessionId');
  if (providers.length !== 1 || sessionIds.length !== 1) routeError('local_concierge_renderer_invalid_input');
  const provider = providers[0] as EngineKind;
  const sessionId = sessionIds[0];
  if (!ENGINE_KINDS.includes(provider) || !SESSION_ID.test(sessionId)) {
    routeError('local_concierge_renderer_invalid_input');
  }
  return { provider, sessionId };
}

/** The app-level pending feed is process-global and accepts no selectors. */
export function requireNoLocalConciergeRendererQuery(url: URL): void {
  if ([...url.searchParams].length !== 0) routeError('local_concierge_renderer_invalid_input');
}

export function campaignIdFromParam(value: string): string {
  if (!IDENTIFIER.test(value)) routeError('local_concierge_renderer_invalid_input');
  return value;
}

export function exactRendererObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) routeError('local_concierge_renderer_invalid_input');
  const object = value as Record<string, unknown>;
  const actualKeys = Object.keys(object);
  if (actualKeys.length !== keys.length
    || actualKeys.some((key) => !keys.includes(key))
    || keys.some((key) => !Object.prototype.hasOwnProperty.call(object, key))) {
    routeError('local_concierge_renderer_invalid_input');
  }
  return object;
}

/**
 * Keep the user-supplied dial target and purpose strictly bounded at the
 * renderer boundary. Neither value is included in a renderer response; the
 * domain owns its protected in-memory handling and durable redaction.
 */
export function directCallInputFromRenderer(value: unknown): { phoneNumber: string; purpose: string } {
  const object = exactRendererObject(value, ['phoneNumber', 'purpose']);
  const { phoneNumber, purpose } = object;
  if (typeof phoneNumber !== 'string'
    || typeof purpose !== 'string'
    || !DIRECT_PHONE_NUMBER.test(phoneNumber)
    || purpose !== purpose.trim()
    || Array.from(purpose).length < 1
    || Array.from(purpose).length > 280
    || DIRECT_CALL_PURPOSE_UNSAFE.test(purpose)) {
    routeError('local_concierge_direct_call_invalid_input');
  }
  return { phoneNumber, purpose };
}

/** Strict, bounded parser which rejects duplicate JSON keys before use. */
export async function readLocalConciergeRendererJson(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    routeError('local_concierge_renderer_content_type_required');
  }
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const bytes = Number(declared);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_REQUEST_BYTES) {
      routeError('local_concierge_renderer_request_too_large');
    }
  }
  if (!request.body) routeError('local_concierge_renderer_invalid_input');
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
        await reader.cancel('Local Concierge renderer request exceeds the body limit.').catch(() => undefined);
        routeError('local_concierge_renderer_request_too_large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return parseLocalConciergeJson(text, MAX_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof LocalConciergeRendererRouteError) throw error;
    routeError('local_concierge_renderer_invalid_input');
  } finally {
    reader.releaseLock();
  }
}

function errorStatus(code: string): number {
  if (code === 'local_concierge_renderer_forbidden') return 403;
  if (code === 'local_concierge_renderer_not_enabled'
    || code === 'local_concierge_direct_call_not_enabled'
    || code === 'local_concierge_macos_handoff_not_enabled'
    || code === 'local_concierge_phone_link_handoff_not_enabled'
    || code === 'local_concierge_business_realtime_not_enabled'
    || code === 'local_concierge_inbound_not_enabled'
    || code === 'local_concierge_campaign_not_found') return 404;
  if (code === 'local_concierge_renderer_request_too_large') return 413;
  if (code === 'local_concierge_renderer_content_type_required') return 415;
  if (code === 'local_concierge_feature_disabled' || code === 'local_concierge_places_unavailable' || code === 'local_concierge_renderer_discovery_unavailable' || code === 'local_concierge_macos_handoff_unavailable' || code === 'local_concierge_phone_link_handoff_unavailable' || code === 'local_concierge_business_realtime_unavailable' || code === 'local_concierge_inbound_unavailable' || code === 'local_concierge_windows_inbound_unavailable') return 503;
  if (/^local_concierge_(?:search_not_ready|authority_not_ready|authority_no_candidates|call_authority_invalid|terminal_transition|campaign_busy|contact_window_closed|direct_call_target_unavailable|macos_handoff_not_ready|macos_handoff_unknown|phone_link_handoff_not_ready|phone_link_handoff_unknown|business_realtime_not_ready|business_realtime_busy|business_realtime_stop_unverified|inbound_busy)$/.test(code)) return 409;
  if (/^local_concierge_(?:renderer_invalid_input|direct_call_invalid_input|invalid_input|.*_invalid|.*_requires_user_evidence)$/.test(code)) return 400;
  return 502;
}

function publicError(code: string): string {
  switch (code) {
    case 'local_concierge_renderer_forbidden': return 'Local Concierge must be requested from the Cortex renderer.';
    case 'local_concierge_renderer_not_enabled': return 'Local Concierge is not enabled for this renderer.';
    case 'local_concierge_direct_call_not_enabled': return 'Direct call staging is not enabled for this renderer.';
    case 'local_concierge_direct_call_target_unavailable': return 'This staged direct target is no longer available for review.';
    case 'local_concierge_macos_handoff_not_enabled': return 'The macOS Phone handoff is not enabled for this renderer.';
    case 'local_concierge_macos_handoff_unavailable': return 'The macOS Phone handoff is unavailable right now.';
    case 'local_concierge_macos_handoff_not_ready': return 'This direct number is not ready for a macOS Phone handoff.';
    case 'local_concierge_macos_handoff_unknown': return 'The macOS Phone handoff could not be verified. Review the call again before retrying.';
    case 'local_concierge_phone_link_handoff_not_enabled': return 'The Windows Phone Link handoff is not enabled for this renderer.';
    case 'local_concierge_phone_link_handoff_unavailable': return 'The Windows Phone Link handoff is unavailable right now.';
    case 'local_concierge_phone_link_handoff_not_ready': return 'This direct number is not ready for a Windows Phone Link handoff.';
    case 'local_concierge_phone_link_handoff_unknown': return 'The Windows Phone Link handoff could not be verified. Review the call again before retrying.';
    case 'local_concierge_business_realtime_not_enabled': return 'AI call audio is not enabled for Local Concierge.';
    case 'local_concierge_business_realtime_not_ready': return 'AI call audio is not ready for this exact Phone handoff.';
    case 'local_concierge_business_realtime_unavailable': return 'AI call audio is unavailable right now.';
    case 'local_concierge_business_realtime_busy': return 'Another AI call-audio action is still in progress.';
    case 'local_concierge_business_realtime_start_failed': return 'AI call audio could not start.';
    case 'local_concierge_business_realtime_stop_unverified': return 'Cortex could not verify that AI call audio stopped. Keep control of the system call and try again.';
    case 'local_concierge_windows_inbound_unavailable': return 'Windows incoming-call answering requires the Cortex desktop app.';
    case 'local_concierge_inbound_not_enabled': return 'Inbound Call Assistant is not enabled on this Mac.';
    case 'local_concierge_inbound_unavailable': return 'Inbound Call Assistant requires the Cortex desktop controller.';
    case 'local_concierge_inbound_busy': return 'Inbound Call Assistant is already handling a call.';
    case 'local_concierge_campaign_not_found': return 'The campaign was not found for this session.';
    case 'local_concierge_renderer_request_too_large': return 'The Local Concierge request is too large.';
    case 'local_concierge_renderer_content_type_required': return 'Local Concierge requests must use application/json.';
    case 'local_concierge_feature_disabled': return 'Local Concierge discovery is not enabled on this machine.';
    case 'local_concierge_places_unavailable':
    case 'local_concierge_renderer_discovery_unavailable': return 'Local Concierge discovery is unavailable right now.';
    case 'local_concierge_search_not_ready': return 'This campaign is not ready for discovery.';
    case 'local_concierge_authority_not_ready': return 'Candidate discovery must finish before requesting call authority.';
    case 'local_concierge_call_authority_invalid': return 'The exact call proposal is no longer current.';
    case 'local_concierge_terminal_transition': return 'A completed campaign cannot be changed.';
    default: return 'Local Concierge could not complete this request.';
  }
}

function response(body: unknown, status: number): Response {
  let text: string;
  try {
    text = JSON.stringify(body);
  } catch {
    text = '';
  }
  if (!text || Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    return new Response(JSON.stringify({
      error: 'The Local Concierge response is too large.',
      code: 'local_concierge_renderer_response_too_large',
    }), {
      status: 500,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return new Response(text, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function localConciergeRendererResponse(body: unknown, status = 200): Response {
  return response(body, status);
}

/** Never reflect unreviewed provider/OS errors to the browser. */
export function localConciergeRendererError(error: unknown): Response {
  const rawCode = typeof (error as { code?: unknown })?.code === 'string'
    ? (error as { code: string }).code
    : '';
  // A Places/network adapter is outside the renderer trust boundary. Do not
  // reflect its code (which could be malformed or carry sensitive text) even
  // though we never reflect its message. Only reviewed local codes cross back.
  const code = PUBLIC_ERROR_CODES.has(rawCode)
    ? rawCode
    : rawCode.startsWith('places_')
      ? 'local_concierge_renderer_discovery_unavailable'
      : 'local_concierge_renderer_internal';
  return response({ error: publicError(code), code }, errorStatus(code));
}

/** Static, safe UI readiness. It intentionally does not inspect device state. */
export function localConciergeRendererReadiness(options: { businessRealtimeAvailable?: boolean } = {}): {
  available: true;
  discoveryEnabled: boolean;
  directCallStagingEnabled: boolean;
  /** A final renderer click may request an external macOS Phone `tel:` UI. */
  macosPhoneHandoffEnabled: boolean;
  /** A final renderer click may request the Windows Phone Link `tel:` UI. */
  phoneLinkHandoffEnabled: boolean;
  /** Windows-only explicit four-endpoint dev route; native proof still runs before AI start. */
  windowsCallAudioEnabled: boolean;
  businessCallRealtimeEnabled: boolean;
  physicalDialing:
    | { supported: true; ready: null; reason: 'checked_before_each_call' }
    | { supported: false; ready: false; reason: 'native_not_certified' };
  unattendedCampaigns: false;
} {
  ensureCallAssistantGrantApplied();
  const flags = localConciergeFeatureFlags();
  const automaticPhoneConfigured = (flags.phoneAutomation || flags.windowsPhoneAutomation)
    && localConciergeNativeHostAvailable();
  return {
    available: true,
    discoveryEnabled: flags.placesSearch,
    directCallStagingEnabled: flags.directCall,
    macosPhoneHandoffEnabled: flags.macosContinuityHandoff && localConciergeNativeHostAvailable(),
    phoneLinkHandoffEnabled: flags.windowsPhoneLinkHandoff && localConciergeNativeHostAvailable(),
    windowsCallAudioEnabled: flags.windowsCallAudio && options.businessRealtimeAvailable === true,
    businessCallRealtimeEnabled: flags.businessCallRealtime && options.businessRealtimeAvailable === true,
    physicalDialing: automaticPhoneConfigured
      ? { supported: true, ready: null, reason: 'checked_before_each_call' }
      : { supported: false, ready: false, reason: 'native_not_certified' },
    unattendedCampaigns: false,
  };
}
