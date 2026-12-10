import { parseLocalConciergeJson, LocalConciergeJsonError } from './json';

/**
 * Server-only, authenticated client for the future Electron-owned Local
 * Concierge controller.  This is deliberately not an IPC or renderer API:
 * Electron gives the Next process a per-launch loopback URL and secret, and
 * this module only talks to the small, fixed controller surface below.
 */
export const LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION = 1 as const;
export const LOCAL_CONCIERGE_HOST_TOKEN_HEADER = 'x-cortex-local-concierge-host-token';

export const LOCAL_CONCIERGE_HOST_PATHS = Object.freeze({
  readiness: '/v1/local-concierge/readiness',
  selfTest: '/v1/local-concierge/self-test',
  dial: '/v1/local-concierge/dial',
  inboundWatch: '/v1/local-concierge/inbound/watch',
  answer: '/v1/local-concierge/answer',
  /** Explicit operator confirmation that an inbound caller already ended. */
  inboundRelease: '/v1/local-concierge/inbound/release',
  handoff: '/v1/local-concierge/handoff',
  hangup: '/v1/local-concierge/hangup',
  reconcile: '/v1/local-concierge/reconcile',
  status: '/v1/local-concierge/status',
  windowsInboundState: '/v1/local-concierge/windows/inbound/state',
  windowsInboundEnable: '/v1/local-concierge/windows/inbound/enable',
  windowsInboundDisable: '/v1/local-concierge/windows/inbound/disable',
  windowsInboundPending: '/v1/local-concierge/windows/inbound/pending',
  windowsInboundMediaState: '/v1/local-concierge/windows/inbound/media-state',
  windowsInboundComplete: '/v1/local-concierge/windows/inbound/complete',
  windowsInboundNoteSaved: '/v1/local-concierge/windows/inbound/note-saved',
  windowsInboundEnd: '/v1/local-concierge/windows/inbound/end',
});

const MAX_REQUEST_BYTES = 12 * 1024;
const MAX_RESPONSE_BYTES = 24 * 1024;
const MAX_OPAQUE_ID_BYTES = 128;
const MAX_DIAL_CAPABILITY_BYTES = 8 * 1024;
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_SELF_TEST_AGE_MS = 31 * 24 * 60 * 60 * 1000;

const CALL_STATES = new Set([
  'idle',
  'preparing',
  // This only records that the external OS/app handoff was requested.  It is
  // never proof of dialing, ringing, connection, or audio transport.
  'handoff_dispatched',
  'awaiting_user_dial',
  'dialing',
  'ringing',
  'connected',
  'ending',
  'ended',
  'blocked',
  'unknown',
]);
const DIAL_MODES = new Set(['disabled', 'assisted', 'automated', 'unattended']);
const SUPPORT_LEVELS = new Set(['unsupported', 'assisted', 'automated', 'unattended']);
const CURRENT_CALL_STATES = new Set(['idle', 'busy', 'unknown']);
const SUPPORT_RANK: Readonly<Record<string, number>> = Object.freeze({
  unsupported: 0,
  assisted: 1,
  automated: 2,
  unattended: 3,
});
const DIAL_MODE_RANK: Readonly<Record<string, number>> = Object.freeze({
  disabled: 0,
  assisted: 1,
  automated: 2,
  unattended: 3,
});
const READINESS_ROW_KEYS = new Set([
  'supported_os',
  'adapter_contract',
  'call_app',
  'call_app_onboarding',
  'phone_reachability',
  'connectivity',
  'accessibility',
  'automation',
  'microphone',
  'output',
  'capture',
  'audio_route',
  'self_test',
  'current_call',
  'compatibility',
]);
const READINESS_STATUSES = new Set(['pass', 'fail', 'unknown', 'not_applicable']);
const AUTOMATED_NOT_APPLICABLE_ROWS = new Set(['accessibility']);
const ASSISTED_REQUIRED_ROWS = Object.freeze([
  'supported_os',
  'adapter_contract',
  'call_app',
  'call_app_onboarding',
  'phone_reachability',
  'connectivity',
  'current_call',
]);
const MANUAL_HANDOFF_REQUIRED_ROWS = Object.freeze([
  'supported_os',
  'adapter_contract',
  'call_app',
]);
const BLOCKER_CODES = new Set([
  'unsupported_platform',
  'unsupported_adapter',
  'adapter_unavailable',
  'adapter_contract_invalid',
  'native_app_not_ready',
  'native_app_onboarding',
  'phone_unreachable',
  'connectivity_unavailable',
  'accessibility_permission_required',
  'automation_permission_required',
  'microphone_permission_required',
  'output_permission_required',
  'capture_permission_required',
  'audio_route_unavailable',
  'audio_route_in_use',
  'windows_call_audio_profile_not_selected',
  'windows_call_audio_engine_dll_missing',
  'windows_call_audio_engine_start_failed',
  'windows_call_audio_engine_login_failed',
  'windows_call_audio_engine_bus_assignment_failed',
  'windows_call_audio_engine_bus_readback_failed',
  'windows_call_audio_engine_probe_failed',
  'windows_call_audio_engine_setup_failed',
  'windows_call_audio_route_missing',
  'windows_call_audio_route_prior_default_missing',
  'windows_call_audio_route_set_failed',
  'windows_call_audio_route_restore_failed',
  'windows_call_audio_route_probe_failed',
  'windows_call_audio_route_unavailable',
  'windows_call_audio_route_unsupported_platform',
  'self_test_required',
  'self_test_stale',
  'current_call_busy',
  'current_call_unknown',
  'compatibility_not_allowlisted',
  'policy_disabled',
  'readiness_unavailable',
  'adapter_dial_failed',
  'inbound_call_not_ringing',
  'answer_unverified',
  'inbound_answer_unsupported',
  'phone_link_window_unavailable',
  'phone_link_focus_failed',
  'phone_link_window_focus_failed',
  'phone_link_keyboard_focus_failed',
  'phone_link_keyboard_control_unavailable',
  'phone_key_input_failed',
  'phone_keypad_digit_failed',
  'phone_accumulator_unavailable',
  'phone_accumulator_clear_failed',
  'phone_accumulator_clear_timeout',
  'phone_accumulator_not_empty',
  'phone_accumulator_update_timeout',
  'phone_accumulator_mismatch',
  'phone_call_button_failed',
  'adapter_handoff_failed',
  'adapter_state_unknown',
  'adapter_observation_invalid',
  'hangup_unverified',
  'controller_disposed',
  'operation_busy',
  'operation_conflict',
  'operation_not_found',
]);
const BLOCKER_ACTIONS = new Set([
  'open_settings',
  'complete_onboarding',
  'reconnect_phone',
  'restore_connectivity',
  'run_self_test',
  'end_existing_call',
  'take_over',
  'retry_later',
  'close_audio_apps',
  'contact_support',
]);

type HostOperation = keyof typeof LOCAL_CONCIERGE_HOST_PATHS;

export interface LocalConciergeOpaqueOperation {
  operationId: string;
  campaignId: string;
  attemptId: string;
  candidateId: string;
}

export interface LocalConciergeNativeDialRequest extends LocalConciergeOpaqueOperation {
  /** A server-minted opaque capability; it is never a phone number or URI. */
  dialCapability: string;
}

/**
 * Same bounded opaque shape as a dial request, but it requests only a manual
 * external call-app handoff.  A successful result is `handoff_dispatched`,
 * never a call lifecycle status.
 */
export interface LocalConciergeNativeHandoffRequest extends LocalConciergeOpaqueOperation {
  dialCapability: string;
}

export interface LocalConciergeNativeBlocker {
  code: string;
  action?: string;
}

export interface LocalConciergeNativeReadinessRow {
  key: string;
  status: 'pass' | 'fail' | 'unknown' | 'not_applicable';
  blocker?: LocalConciergeNativeBlocker;
}

export interface LocalConciergeNativeReadiness {
  protocolVersion: typeof LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION;
  checkedAt: string;
  supportLevel: 'unsupported' | 'assisted' | 'automated' | 'unattended';
  dialMode: 'disabled' | 'assisted' | 'automated' | 'unattended';
  currentCall: 'idle' | 'busy' | 'unknown';
  rows: readonly LocalConciergeNativeReadinessRow[];
  selfTestAgeMs: number | null;
  compatibilityAllowlisted: boolean;
  readyForManualHandoff: boolean;
  readyForAssisted: boolean;
  readyForAutomated: boolean;
  readyForUnattended: boolean;
  readyForDial: boolean;
}

export interface LocalConciergeNativeCallStatus {
  protocolVersion: typeof LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION;
  active: boolean;
  blocksNewCalls: boolean;
  state: string;
  sequence: number;
  operation: LocalConciergeOpaqueOperation | null;
  blocker: LocalConciergeNativeBlocker | null;
  dialMode: 'disabled' | 'assisted' | 'automated' | 'unattended' | null;
}

export interface LocalConciergeNativeInboundWatch {
  state: 'ringing' | 'idle' | 'busy';
}

export interface LocalConciergeNativeBridge {
  readiness(): Promise<LocalConciergeNativeReadiness>;
  selfTest(): Promise<LocalConciergeNativeReadiness>;
  status(): Promise<LocalConciergeNativeCallStatus>;
  dial(input: LocalConciergeNativeDialRequest): Promise<LocalConciergeNativeCallStatus>;
  /** Read-only bounded long-poll; it never consumes the native call slot. */
  watchInbound(): Promise<LocalConciergeNativeInboundWatch>;
  /** Answer a currently ringing call using only an opaque operation scope. */
  answer(input: LocalConciergeOpaqueOperation): Promise<LocalConciergeNativeCallStatus>;
  /**
   * Restore only this inbound call's retained audio lease after the renderer
   * operator explicitly confirms the caller has already ended the call. This
   * command never clicks Phone or infers a caller hang-up from accessibility.
   */
  releaseInbound(input: LocalConciergeOpaqueOperation): Promise<LocalConciergeNativeCallStatus>;
  handoff(input: LocalConciergeNativeHandoffRequest): Promise<LocalConciergeNativeCallStatus>;
  hangup(input: LocalConciergeOpaqueOperation): Promise<LocalConciergeNativeCallStatus>;
  /** Retry cleanup only for the exact ambiguous operation returned by status. */
  reconcile(input: LocalConciergeOpaqueOperation): Promise<LocalConciergeNativeCallStatus>;
  windowsInboundState(): Promise<WindowsInboundState>;
  windowsInboundEnable(): Promise<WindowsInboundState>;
  windowsInboundDisable(): Promise<WindowsInboundState>;
  windowsInboundPending(): Promise<readonly WindowsInboundPending[]>;
  windowsInboundMediaState(input: { sessionId: string; state: WindowsInboundMediaState }): Promise<WindowsInboundState>;
  windowsInboundComplete(input: { sessionId: string }): Promise<WindowsInboundState>;
  windowsInboundNoteSaved(input: { sessionId: string; noteId: string }): Promise<WindowsInboundState>;
  windowsInboundEnd(input: { sessionId: string }): Promise<WindowsInboundState>;
}

export type WindowsInboundMediaState = 'media_connected' | 'audio_active' | 'output_energy' | 'disclosure_complete';
export interface WindowsInboundState {
  platform: 'windows';
  available: boolean;
  enabled: boolean;
  service: 'disabled' | 'starting' | 'watching' | 'enabled_not_ready' | 'stopping' | 'recovering';
  readiness: 'ready' | 'not_ready' | 'unknown';
  activeCall: boolean;
  callPhase: 'preparing_media' | 'answering' | 'connected' | 'conversing' | 'ending' | null;
  blockerCode?: string;
}

export interface WindowsInboundPending {
  owner: { provider: 'codex'; sessionId: string };
  campaignId: string;
  phonePlatform: 'windows';
  callKind: 'windows-inbound';
  dialStartedAt: string;
  nativeConnected: boolean;
}

export interface LocalConciergeNativeBridgeOptions {
  /** Defaults to the Electron-created environment visible only to Next. */
  env?: LocalConciergeHostEnvironment;
  /** Test-only dependency injection; production uses the process fetch. */
  fetchImpl?: typeof fetch;
  /** A server-owned bound, clamped to 1–60 seconds. */
  timeoutMs?: number;
}

/** Only the two Electron-owned values are read from environment. */
export interface LocalConciergeHostEnvironment {
  ELECTRON_LOCAL_CONCIERGE_HOST_URL?: string;
  ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN?: string;
}

export class LocalConciergeNativeBridgeError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'LocalConciergeNativeBridgeError';
  }
}

interface HostConfig {
  origin: string;
  token: string;
}

interface HostFailureEnvelope {
  protocolVersion: typeof LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION;
  ok: false;
  error: { code: string };
}

interface HostSuccessEnvelope {
  protocolVersion: typeof LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION;
  ok: true;
  result: unknown;
}

function bridgeError(message: string, code: string, status: number): never {
  throw new LocalConciergeNativeBridgeError(message, code, status);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function safeRemoteCode(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z][a-z0-9._-]{0,95}$/.test(value) ? value : null;
}

function hostConfig(env: LocalConciergeHostEnvironment): HostConfig {
  const rawUrl = env.ELECTRON_LOCAL_CONCIERGE_HOST_URL;
  const token = env.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN;
  if (typeof rawUrl !== 'string' || !rawUrl || typeof token !== 'string' || !token) {
    return bridgeError(
      'Local Concierge calls require the Cortex desktop controller.',
      'local_concierge_desktop_required',
      503,
    );
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return bridgeError(
      'The Local Concierge desktop controller configuration is invalid.',
      'local_concierge_desktop_required',
      503,
    );
  }
  // Do not accept localhost aliases, a default port, credentials, paths, or
  // query text.  Electron chooses one ephemeral IPv4 loopback listener and
  // Next may only use that exact origin; this avoids turning configuration
  // into an arbitrary server-side request primitive.
  if (
    url.protocol !== 'http:'
    || url.hostname !== '127.0.0.1'
    || !url.port
    || url.pathname !== '/'
    || url.search
    || url.hash
    || url.username
    || url.password
  ) {
    return bridgeError(
      'The Local Concierge desktop controller configuration is invalid.',
      'local_concierge_desktop_required',
      503,
    );
  }
  const port = Number(url.port);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    return bridgeError(
      'The Local Concierge desktop controller configuration is invalid.',
      'local_concierge_desktop_required',
      503,
    );
  }
  // A launch token may be a hexadecimal string or UUID-style opaque value.
  // It must never contain line breaks, whitespace, or HTTP delimiters.
  if (
    token.length < 32
    || token.length > 512
    || !/^[A-Za-z0-9._-]+$/.test(token)
  ) {
    return bridgeError(
      'The Local Concierge desktop controller configuration is invalid.',
      'local_concierge_desktop_required',
      503,
    );
  }
  return { origin: url.origin, token };
}

/**
 * Return a validated host configuration without leaking its launch token. It
 * is useful to route-level readiness checks, which should report desktop
 * absence rather than attempting discovery or an external request.
 */
export function localConciergeNativeHostAvailable(
  env: LocalConciergeHostEnvironment = process.env as LocalConciergeHostEnvironment,
): boolean {
  try {
    hostConfig(env);
    return true;
  } catch {
    return false;
  }
}

function boundedTimeout(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.max(1_000, Math.min(MAX_TIMEOUT_MS, Math.floor(value!)));
}

function assertOpaqueId(value: unknown, label: string): string {
  // The native controller receives this ID next to an opaque dial capability.
  // Do not let an otherwise syntactically valid bare phone number masquerade
  // as an identifier; that would turn the bridge into a raw-target carrier.
  const rawPhoneLike = typeof value === 'string'
    && /^(?:\+|00)?\d(?:[\s().-]*\d){7,14}$/.test(value);
  if (
    typeof value !== 'string'
    || !value
    || rawPhoneLike
    || Buffer.byteLength(value, 'utf8') > MAX_OPAQUE_ID_BYTES
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  ) {
    return bridgeError(
      `The Local Concierge ${label} is invalid.`,
      'local_concierge_native_request_invalid',
      400,
    );
  }
  return value;
}

function assertOperation(value: unknown): LocalConciergeOpaqueOperation {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    return bridgeError(
      'The Local Concierge native operation is invalid.',
      'local_concierge_native_request_invalid',
      400,
    );
  }
  return Object.freeze({
    operationId: assertOpaqueId(value.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.candidateId, 'candidate id'),
  });
}

function assertCapabilityBoundRequest(input: unknown, actionLabel: 'dial' | 'manual handoff'): LocalConciergeNativeDialRequest {
  if (!isPlainRecord(input) || !hasExactKeys(input, ['operationId', 'campaignId', 'attemptId', 'candidateId', 'dialCapability'])) {
    return bridgeError(
      `The Local Concierge native ${actionLabel} request is invalid.`,
      'local_concierge_native_request_invalid',
      400,
    );
  }
  const operation = assertOperation({
    operationId: input.operationId,
    campaignId: input.campaignId,
    attemptId: input.attemptId,
    candidateId: input.candidateId,
  });
  const dialCapability = input.dialCapability;
  if (
    typeof dialCapability !== 'string'
    || Buffer.byteLength(dialCapability, 'utf8') < 16
    || Buffer.byteLength(dialCapability, 'utf8') > MAX_DIAL_CAPABILITY_BYTES
    || !/^[A-Za-z0-9._-]+$/.test(dialCapability)
  ) {
    return bridgeError(
      'The Local Concierge native capability is invalid.',
      'local_concierge_native_request_invalid',
      400,
    );
  }
  const result = Object.freeze({ ...operation, dialCapability });
  const bytes = Buffer.byteLength(JSON.stringify(result), 'utf8');
  if (bytes > MAX_REQUEST_BYTES) {
    return bridgeError(
      `The Local Concierge native ${actionLabel} request is too large.`,
      'local_concierge_native_request_invalid',
      400,
    );
  }
  return result;
}

function assertDial(input: unknown): LocalConciergeNativeDialRequest {
  return assertCapabilityBoundRequest(input, 'dial');
}

function assertHandoff(input: unknown): LocalConciergeNativeHandoffRequest {
  return assertCapabilityBoundRequest(input, 'manual handoff');
}

function assertBlocker(value: unknown): LocalConciergeNativeBlocker | null {
  if (value === null) return null;
  if (!isPlainRecord(value)) return null;
  if (!hasExactKeys(value, value.action === undefined ? ['code'] : ['code', 'action'])) return null;
  if (typeof value.code !== 'string' || !BLOCKER_CODES.has(value.code)) return null;
  if (value.action !== undefined && (typeof value.action !== 'string' || !BLOCKER_ACTIONS.has(value.action))) return null;
  return value.action === undefined
    ? Object.freeze({ code: value.code })
    : Object.freeze({ code: value.code, action: value.action });
}

function assertStatus(value: unknown): LocalConciergeNativeCallStatus {
  if (
    !isPlainRecord(value)
    || !hasExactKeys(value, ['protocolVersion', 'active', 'blocksNewCalls', 'state', 'sequence', 'operation', 'blocker', 'dialMode'])
    || value.protocolVersion !== LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION
    || typeof value.active !== 'boolean'
    || typeof value.blocksNewCalls !== 'boolean'
    || typeof value.state !== 'string'
    || !CALL_STATES.has(value.state)
    || !isNonNegativeSafeInteger(value.sequence)
    || (value.dialMode !== null && (typeof value.dialMode !== 'string' || !DIAL_MODES.has(value.dialMode)))
  ) {
    return bridgeError(
      'The Local Concierge desktop controller returned an invalid status.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  const operation = value.operation === null ? null : assertOperationResponse(value.operation);
  const blocker = assertBlocker(value.blocker);
  if (value.blocker !== null && !blocker) {
    return bridgeError(
      'The Local Concierge desktop controller returned an invalid status.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if (value.state === 'idle' && (value.active || value.operation !== null || value.dialMode !== null || value.sequence !== 0 || blocker !== null)) {
    return bridgeError(
      'The Local Concierge desktop controller returned an invalid idle status.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if (value.state !== 'idle' && (!operation || value.dialMode === null)) {
    return bridgeError(
      'The Local Concierge desktop controller returned an incomplete call status.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if (value.state === 'handoff_dispatched' && (value.active || value.blocksNewCalls || blocker !== null)) {
    return bridgeError(
      'The Local Concierge desktop controller returned an invalid external handoff status.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if ((value.state === 'blocked' || value.state === 'unknown') && !blocker) {
    return bridgeError(
      'The Local Concierge desktop controller returned an incomplete call status.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  return Object.freeze({
    protocolVersion: LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION,
    active: value.active,
    blocksNewCalls: value.blocksNewCalls,
    state: value.state,
    sequence: value.sequence,
    operation,
    blocker,
    dialMode: value.dialMode as LocalConciergeNativeCallStatus['dialMode'],
  });
}

function assertInboundWatch(value: unknown): LocalConciergeNativeInboundWatch {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['state'])
    || typeof value.state !== 'string'
    || !['ringing', 'idle', 'busy'].includes(value.state)) {
    return bridgeError(
      'The Local Concierge desktop controller returned an invalid inbound watch result.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  return Object.freeze({ state: value.state as LocalConciergeNativeInboundWatch['state'] });
}

function assertOperationResponse(value: unknown): LocalConciergeOpaqueOperation {
  try {
    return assertOperation(value);
  } catch {
    return bridgeError(
      'The Local Concierge desktop controller returned an invalid operation.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
}

function assertWindowsInboundState(value: unknown): WindowsInboundState {
  if (!isPlainRecord(value)) return bridgeError('The Windows inbound controller returned invalid state.', 'local_concierge_host_protocol_error', 502);
  const optionalBlocker = Object.prototype.hasOwnProperty.call(value, 'blockerCode');
  if (!hasExactKeys(value, ['platform', 'available', 'enabled', 'service', 'readiness', 'activeCall', 'callPhase', ...(optionalBlocker ? ['blockerCode'] : [])])
    || value.platform !== 'windows' || typeof value.available !== 'boolean' || typeof value.enabled !== 'boolean'
    || !['disabled', 'starting', 'watching', 'enabled_not_ready', 'stopping', 'recovering'].includes(String(value.service))
    || !['ready', 'not_ready', 'unknown'].includes(String(value.readiness)) || typeof value.activeCall !== 'boolean'
    || (value.callPhase !== null && !['preparing_media', 'answering', 'connected', 'conversing', 'ending'].includes(String(value.callPhase)))
    || (optionalBlocker && (typeof value.blockerCode !== 'string' || !/^[a-z0-9_]{1,80}$/.test(value.blockerCode)))) {
    return bridgeError('The Windows inbound controller returned invalid state.', 'local_concierge_host_protocol_error', 502);
  }
  return Object.freeze(value as unknown as WindowsInboundState);
}

function assertWindowsInboundPending(value: unknown): readonly WindowsInboundPending[] {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['pending']) || !Array.isArray(value.pending) || value.pending.length > 1) {
    return bridgeError('The Windows inbound controller returned invalid pending state.', 'local_concierge_host_protocol_error', 502);
  }
  const pending = value.pending.map((item) => {
    if (!isPlainRecord(item) || !hasExactKeys(item, ['owner', 'campaignId', 'phonePlatform', 'callKind', 'dialStartedAt', 'nativeConnected'])
      || !isPlainRecord(item.owner) || !hasExactKeys(item.owner, ['provider', 'sessionId']) || item.owner.provider !== 'codex'
      || item.phonePlatform !== 'windows' || item.callKind !== 'windows-inbound' || typeof item.nativeConnected !== 'boolean'
      || !isIsoInstant(item.dialStartedAt)) {
      return bridgeError('The Windows inbound controller returned invalid pending state.', 'local_concierge_host_protocol_error', 502);
    }
    return Object.freeze({
      owner: Object.freeze({ provider: 'codex' as const, sessionId: assertOpaqueId(item.owner.sessionId, 'inbound session id') }),
      campaignId: assertOpaqueId(item.campaignId, 'inbound campaign id'),
      phonePlatform: 'windows' as const,
      callKind: 'windows-inbound' as const,
      dialStartedAt: item.dialStartedAt,
      nativeConnected: item.nativeConnected,
    });
  });
  return Object.freeze(pending);
}

function windowsInboundSession(value: unknown): { sessionId: string } {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['sessionId'])) {
    return bridgeError('The Windows inbound session request is invalid.', 'local_concierge_native_request_invalid', 400);
  }
  return Object.freeze({ sessionId: assertOpaqueId(value.sessionId, 'inbound session id') });
}

function windowsInboundNote(value: unknown): { sessionId: string; noteId: string } {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['sessionId', 'noteId'])
    || typeof value.noteId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.md$/.test(value.noteId)) {
    return bridgeError('The Windows inbound note request is invalid.', 'local_concierge_native_request_invalid', 400);
  }
  return Object.freeze({ ...windowsInboundSession({ sessionId: value.sessionId }), noteId: value.noteId });
}

function assertReadinessRow(value: unknown): LocalConciergeNativeReadinessRow | null {
  if (!isPlainRecord(value)) return null;
  if (!hasExactKeys(value, value.blocker === undefined ? ['key', 'status'] : ['key', 'status', 'blocker'])) return null;
  if (typeof value.key !== 'string' || !READINESS_ROW_KEYS.has(value.key)) return null;
  if (typeof value.status !== 'string' || !READINESS_STATUSES.has(value.status)) return null;
  const blocker = value.blocker === undefined ? undefined : assertBlocker(value.blocker);
  if (value.blocker !== undefined && !blocker) return null;
  if ((value.status === 'pass' || value.status === 'not_applicable') && blocker) return null;
  return blocker
    ? Object.freeze({ key: value.key, status: value.status as LocalConciergeNativeReadinessRow['status'], blocker })
    : Object.freeze({ key: value.key, status: value.status as LocalConciergeNativeReadinessRow['status'] });
}

function assertReadiness(value: unknown): LocalConciergeNativeReadiness {
  if (
    !isPlainRecord(value)
    || !hasExactKeys(value, [
      'protocolVersion', 'checkedAt', 'supportLevel', 'dialMode', 'currentCall', 'rows', 'selfTestAgeMs',
      'compatibilityAllowlisted', 'readyForManualHandoff', 'readyForAssisted', 'readyForAutomated', 'readyForUnattended', 'readyForDial',
    ])
    || value.protocolVersion !== LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION
    || !isIsoInstant(value.checkedAt)
    || typeof value.supportLevel !== 'string'
    || !SUPPORT_LEVELS.has(value.supportLevel)
    || typeof value.dialMode !== 'string'
    || !DIAL_MODES.has(value.dialMode)
    || typeof value.currentCall !== 'string'
    || !CURRENT_CALL_STATES.has(value.currentCall)
    || !Array.isArray(value.rows)
    || value.rows.length !== READINESS_ROW_KEYS.size
    || !isSelfTestAge(value.selfTestAgeMs)
    || typeof value.compatibilityAllowlisted !== 'boolean'
    || typeof value.readyForManualHandoff !== 'boolean'
    || typeof value.readyForAssisted !== 'boolean'
    || typeof value.readyForAutomated !== 'boolean'
    || typeof value.readyForUnattended !== 'boolean'
    || typeof value.readyForDial !== 'boolean'
  ) {
    return bridgeError(
      'The Local Concierge desktop controller returned invalid readiness evidence.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  const rows = value.rows.map(assertReadinessRow);
  if (rows.some((row) => !row) || new Set(rows.map((row) => row!.key)).size !== READINESS_ROW_KEYS.size) {
    return bridgeError(
      'The Local Concierge desktop controller returned invalid readiness evidence.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  const currentCall = rows.find((row) => row!.key === 'current_call')!;
  const expectedCurrentCallStatus = value.currentCall === 'idle' ? 'pass' : value.currentCall === 'busy' ? 'fail' : 'unknown';
  if (currentCall!.status !== expectedCurrentCallStatus) {
    return bridgeError(
      'The Local Concierge desktop controller returned inconsistent readiness evidence.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if (DIAL_MODE_RANK[value.dialMode] > SUPPORT_RANK[value.supportLevel]) {
    return bridgeError(
      'The Local Concierge desktop controller returned inconsistent readiness evidence.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  const rowByKey = new Map(rows.map((row) => [row!.key, row!]));
  const allRowsSatisfied = (keys: readonly string[], allowNotApplicable = false) => keys.every((key) => {
    const status = rowByKey.get(key)?.status;
    return status === 'pass'
      || (allowNotApplicable && AUTOMATED_NOT_APPLICABLE_ROWS.has(key) && status === 'not_applicable');
  });
  const selfTestFresh = value.selfTestAgeMs !== null;
  const readyForManualHandoff = value.supportLevel !== 'unsupported' && allRowsSatisfied(MANUAL_HANDOFF_REQUIRED_ROWS);
  const readyForAssisted = value.supportLevel !== 'unsupported' && allRowsSatisfied(ASSISTED_REQUIRED_ROWS);
  const readyForAutomated = SUPPORT_RANK[value.supportLevel] >= SUPPORT_RANK.automated
    && value.compatibilityAllowlisted
    && selfTestFresh
    && allRowsSatisfied([...READINESS_ROW_KEYS], true);
  const readyForUnattended = SUPPORT_RANK[value.supportLevel] >= SUPPORT_RANK.unattended
    && value.compatibilityAllowlisted
    && selfTestFresh
    && allRowsSatisfied([...READINESS_ROW_KEYS], true);
  const readyForDial = value.dialMode === 'assisted'
    ? readyForAssisted
    : value.dialMode === 'automated'
      ? readyForAutomated
      : value.dialMode === 'unattended'
        ? readyForUnattended
        : false;
  if (
    value.readyForManualHandoff !== readyForManualHandoff
    || value.readyForAssisted !== readyForAssisted
    || value.readyForAutomated !== readyForAutomated
    || value.readyForUnattended !== readyForUnattended
    || value.readyForDial !== readyForDial
  ) {
    return bridgeError(
      'The Local Concierge desktop controller returned inconsistent readiness evidence.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  return Object.freeze({
    protocolVersion: LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION,
    checkedAt: value.checkedAt,
    supportLevel: value.supportLevel as LocalConciergeNativeReadiness['supportLevel'],
    dialMode: value.dialMode as LocalConciergeNativeReadiness['dialMode'],
    currentCall: value.currentCall as LocalConciergeNativeReadiness['currentCall'],
    rows: Object.freeze(rows as LocalConciergeNativeReadinessRow[]),
    selfTestAgeMs: value.selfTestAgeMs,
    compatibilityAllowlisted: value.compatibilityAllowlisted,
    readyForManualHandoff: value.readyForManualHandoff,
    readyForAssisted: value.readyForAssisted,
    readyForAutomated: value.readyForAutomated,
    readyForUnattended: value.readyForUnattended,
    readyForDial: value.readyForDial,
  });
}

function isIsoInstant(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 40) return false;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  try {
    return parsed.toISOString() === `${match[1]}.${(match[2] || '').padEnd(3, '0')}Z`;
  } catch {
    return false;
  }
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isSelfTestAge(value: unknown): value is number | null {
  return value === null || (isNonNegativeSafeInteger(value) && value <= MAX_SELF_TEST_AGE_MS);
}

function endpoint(config: HostConfig, operation: HostOperation): string {
  const url = new URL(LOCAL_CONCIERGE_HOST_PATHS[operation], config.origin);
  // This is intentionally defensive even though paths are constants.  A
  // future refactor must not accidentally make this a cross-origin client.
  if (url.origin !== config.origin || url.search || url.hash || url.username || url.password) {
    return bridgeError(
      'The Local Concierge desktop controller configuration is invalid.',
      'local_concierge_desktop_required',
      503,
    );
  }
  return url.toString();
}

async function readBoundedText(response: Response): Promise<string> {
  const declared = response.headers.get('content-length');
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_RESPONSE_BYTES) {
      return bridgeError(
        'The Local Concierge desktop controller response is too large.',
        'local_concierge_host_protocol_error',
        502,
      );
    }
  }
  if (!response.body) {
    return bridgeError(
      'The Local Concierge desktop controller response is invalid.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        return bridgeError(
          'The Local Concierge desktop controller response is too large.',
          'local_concierge_host_protocol_error',
          502,
        );
      }
      chunks.push(next.value);
    }
  } catch (error) {
    if (error instanceof LocalConciergeNativeBridgeError) throw error;
    return bridgeError(
      'The Local Concierge desktop controller response could not be read.',
      'local_concierge_host_protocol_error',
      502,
    );
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(joined);
  } catch {
    return bridgeError(
      'The Local Concierge desktop controller response is invalid.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
}

function parseEnvelope(text: string, response: Response): HostSuccessEnvelope | HostFailureEnvelope {
  const contentType = response.headers.get('content-type') || '';
  if (!/^application\/json(?:;|$)/i.test(contentType)) {
    return bridgeError(
      'The Local Concierge desktop controller response is invalid.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  let value: unknown;
  try {
    value = parseLocalConciergeJson(text, MAX_RESPONSE_BYTES);
  } catch (error) {
    if (!(error instanceof LocalConciergeJsonError)) throw error;
    return bridgeError(
      'The Local Concierge desktop controller response is invalid.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if (!isPlainRecord(value) || value.protocolVersion !== LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION || typeof value.ok !== 'boolean') {
    return bridgeError(
      'The Local Concierge desktop controller response is invalid.',
      'local_concierge_host_protocol_error',
      502,
    );
  }
  if (value.ok === true && hasExactKeys(value, ['protocolVersion', 'ok', 'result'])) {
    if (!response.ok) {
      return bridgeError(
        'The Local Concierge desktop controller response is invalid.',
        'local_concierge_host_protocol_error',
        502,
      );
    }
    return { protocolVersion: LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION, ok: true, result: value.result };
  }
  if (
    value.ok === false
    && !response.ok
    && hasExactKeys(value, ['protocolVersion', 'ok', 'error'])
    && isPlainRecord(value.error)
    && hasExactKeys(value.error, ['code'])
  ) {
    const code = safeRemoteCode(value.error.code);
    if (!code) {
      return bridgeError(
        'The Local Concierge desktop controller response is invalid.',
        'local_concierge_host_protocol_error',
        502,
      );
    }
    return { protocolVersion: LOCAL_CONCIERGE_HOST_PROTOCOL_VERSION, ok: false, error: { code } };
  }
  return bridgeError(
    'The Local Concierge desktop controller response is invalid.',
    'local_concierge_host_protocol_error',
    502,
  );
}

/**
 * Construct the server-only bridge.  The only mutable request values it
 * permits are the controller's opaque operation scope and host-issued dial
 * capability.  In particular this module has no argument for a target,
 * device, selector, URI, script, or arbitrary endpoint.
 */
export function createLocalConciergeNativeBridge(
  options: LocalConciergeNativeBridgeOptions = {},
): LocalConciergeNativeBridge {
  const config = hostConfig(options.env ?? process.env as LocalConciergeHostEnvironment);
  const fetchImpl = options.fetchImpl ?? fetch;
  if (typeof fetchImpl !== 'function') {
    return bridgeError(
      'The Local Concierge desktop controller is unavailable.',
      'local_concierge_desktop_required',
      503,
    );
  }
  const timeoutMs = boundedTimeout(options.timeoutMs);

  async function call<T>(
    operation: HostOperation,
    method: 'GET' | 'POST',
    body: object | undefined,
    parseResult: (value: unknown) => T,
  ): Promise<T> {
    const controller = new AbortController();
    // The read-only inbound watcher is intentionally allowed to wait through
    // its full 20-second AX window. Keep every write-capable operation on the
    // normal bounded bridge timeout.
    const operationTimeoutMs = operation === 'inboundWatch'
      ? Math.max(timeoutMs, 30_000)
      : timeoutMs;
    const timer = setTimeout(() => controller.abort(), operationTimeoutMs);
    try {
      const response = await fetchImpl(endpoint(config, operation), {
        method,
        headers: {
          [LOCAL_CONCIERGE_HOST_TOKEN_HEADER]: config.token,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
      });
      const envelope = parseEnvelope(await readBoundedText(response), response);
      if (!envelope.ok) {
        return bridgeError(
          'The Local Concierge desktop controller rejected this operation.',
          envelope.error.code,
          response.status >= 400 && response.status <= 599 ? response.status : 503,
        );
      }
      return parseResult(envelope.result);
    } catch (error) {
      if (error instanceof LocalConciergeNativeBridgeError) throw error;
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return bridgeError(
          'The Local Concierge desktop controller did not respond in time.',
          'local_concierge_host_timeout',
          504,
        );
      }
      return bridgeError(
        'Cortex could not reach its Local Concierge desktop controller.',
        'local_concierge_desktop_required',
        503,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    readiness: () => call('readiness', 'GET', undefined, assertReadiness),
    selfTest: () => call('selfTest', 'POST', undefined, assertReadiness),
    status: () => call('status', 'GET', undefined, assertStatus),
    dial: (input: LocalConciergeNativeDialRequest) => {
      const request = assertDial(input);
      return call('dial', 'POST', request, assertStatus);
    },
    watchInbound: () => call('inboundWatch', 'GET', undefined, assertInboundWatch),
    answer: (input: LocalConciergeOpaqueOperation) => call('answer', 'POST', assertOperation(input), assertStatus),
    releaseInbound: (input: LocalConciergeOpaqueOperation) => call('inboundRelease', 'POST', assertOperation(input), assertStatus),
    handoff: (input: LocalConciergeNativeHandoffRequest) => {
      const request = assertHandoff(input);
      return call('handoff', 'POST', request, assertStatus);
    },
    // The Electron controller defaults a missing reason to a bounded cleanup
    // context.  Keeping the reason out of this public client prevents a model
    // or a route from turning it into another free-form native command.
    hangup: (input: LocalConciergeOpaqueOperation) => call('hangup', 'POST', assertOperation(input), assertStatus),
    // Reconcile has the same exact opaque wire shape but a narrower host-side
    // state predicate: it may repeat cleanup for an ambiguous retained
    // operation and can never dial or take over a healthy active call.
    reconcile: (input: LocalConciergeOpaqueOperation) => call('reconcile', 'POST', assertOperation(input), assertStatus),
    windowsInboundState: () => call('windowsInboundState', 'GET', undefined, assertWindowsInboundState),
    windowsInboundEnable: () => call('windowsInboundEnable', 'POST', {}, assertWindowsInboundState),
    windowsInboundDisable: () => call('windowsInboundDisable', 'POST', {}, assertWindowsInboundState),
    windowsInboundPending: () => call('windowsInboundPending', 'GET', undefined, assertWindowsInboundPending),
    windowsInboundMediaState: (input: { sessionId: string; state: WindowsInboundMediaState }) => {
      const session = windowsInboundSession({ sessionId: input?.sessionId });
      if (!['media_connected', 'audio_active', 'output_energy', 'disclosure_complete'].includes(String(input?.state))) {
        return bridgeError('The Windows inbound media state is invalid.', 'local_concierge_native_request_invalid', 400);
      }
      return call('windowsInboundMediaState', 'POST', { ...session, state: input.state }, assertWindowsInboundState);
    },
    windowsInboundComplete: (input: { sessionId: string }) => call('windowsInboundComplete', 'POST', windowsInboundSession(input), assertWindowsInboundState),
    windowsInboundNoteSaved: (input: { sessionId: string; noteId: string }) => call('windowsInboundNoteSaved', 'POST', windowsInboundNote(input), assertWindowsInboundState),
    windowsInboundEnd: (input: { sessionId: string }) => call('windowsInboundEnd', 'POST', windowsInboundSession(input), assertWindowsInboundState),
  });
}

/** Create a bridge from the current server process environment. */
export function localConciergeNativeBridge(): LocalConciergeNativeBridge {
  return createLocalConciergeNativeBridge();
}
