'use strict';

// Windows Phone Link adapter for the Local Concierge manual handoff.
//
// Phone Link does not expose a supported public dialing API. The reviewed
// Windows path therefore mirrors the macOS assisted contract: prove that the
// fixed Phone Link package is installed, decrypt one host-minted capability,
// and ask Windows to open exactly one tel: URI. It deliberately does not
// claim that a call was dialed, connected, or ended, and it does not attempt
// arbitrary UI Automation against a user's Phone Link window. The separately
// gated automatic path uses only the fixed reviewed runner below.

const { execFile } = require('node:child_process');

const {
  LOCAL_CONCIERGE_PROTOCOL_VERSION,
} = require('./local-concierge-protocol');
const {
  openSealedCapability,
} = require('./local-concierge-macos');
const {
  hasExactKeys,
  isValidOpaqueId,
  readSafeNow,
} = require('./local-concierge-validation');
const {
  WINDOWS_PHONE_LINK_AUTOMATION_BUILD,
  WINDOWS_PHONE_LINK_OS_BUILD,
  createWindowsPhoneAutomationRunner,
} = require('./local-concierge-windows-phone-automation');
const {
  WINDOWS_CALL_AUDIO_READINESS_BLOCKER_CODES,
} = require('./local-concierge-windows-call-audio');

const WINDOWS_PHONE_LINK_PACKAGE = 'Microsoft.YourPhone';
const WINDOWS_PHONE_LINK_APP_ID = 'Microsoft.YourPhone_8wekyb3d8bbwe!App';
const WINDOWS_PHONE_LINK_PROBE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  `$package = Get-AppxPackage -Name '${WINDOWS_PHONE_LINK_PACKAGE}' -ErrorAction SilentlyContinue`,
  "if ($null -ne $package) { 'installed' } else { 'missing' }",
].join('; ');
// Windows PowerShell can emit bounded progress records as CLIXML on stderr
// even for a read-only AppX query. Keep enough room for that wrapper while
// still preventing command output from becoming a diagnostics channel.
const MAX_PROBE_OUTPUT_BYTES = 16 * 1024;
const WINDOWS_PHONE_LINK_DIAL_FAILURE_CODES = new Set([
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
]);

function automaticDialFailureBlocker(code) {
  return WINDOWS_PHONE_LINK_DIAL_FAILURE_CODES.has(code)
    ? { code, action: 'take_over' }
    : { code: 'adapter_dial_failed', action: 'take_over' };
}

class LocalConciergeWindowsAdapterError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'LocalConciergeWindowsAdapterError';
    this.code = code;
  }
}

function adapterError(message, code) {
  throw new LocalConciergeWindowsAdapterError(message, code);
}

function assertOpaqueId(value, label) {
  if (!isValidOpaqueId(value)) {
    adapterError(`The local concierge ${label} is invalid.`, 'windows_phone_link_capability_invalid');
  }
  return value;
}

function validateOperation(value) {
  if (!hasExactKeys(value, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
    adapterError('The local concierge Phone Link operation is invalid.', 'windows_phone_link_handoff_invalid');
  }
  return {
    operationId: assertOpaqueId(value.operationId, 'operation id'),
    campaignId: assertOpaqueId(value.campaignId, 'campaign id'),
    attemptId: assertOpaqueId(value.attemptId, 'attempt id'),
    candidateId: assertOpaqueId(value.candidateId, 'candidate id'),
  };
}

function validateCommand(value) {
  if (!hasExactKeys(value, ['protocolVersion', 'operation', 'dialCapability', 'action', 'report'])
    || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
    || value.action !== 'manual_external_handoff'
    || typeof value.dialCapability !== 'string'
    || typeof value.report !== 'function') {
    adapterError('The local concierge Phone Link handoff command is invalid.', 'windows_phone_link_handoff_invalid');
  }
  return Object.freeze({
    operation: validateOperation(value.operation),
    dialCapability: value.dialCapability,
    report: value.report,
  });
}

function safeNow(now) {
  const value = readSafeNow(now);
  if (value === null) {
    adapterError('The local concierge Phone Link clock is unavailable.', 'windows_phone_link_capability_invalid');
  }
  return value;
}

function runPowerShellProbe({
  execFileImpl = execFile,
  platform = process.platform,
  timeoutMs = 5_000,
} = {}) {
  if (platform !== 'win32') return Promise.resolve(false);
  const encoded = Buffer.from(WINDOWS_PHONE_LINK_PROBE_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFileImpl(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: MAX_PROBE_OUTPUT_BYTES },
      (error, stdout) => resolve(!error && String(stdout).trim() === 'installed'),
    );
  });
}

function createReadiness({ platform, phoneLinkInstalled }) {
  const supported = platform === 'win32';
  const appReady = supported && phoneLinkInstalled === true;
  return {
    supportLevel: supported ? 'assisted' : 'unsupported',
    dialMode: 'disabled',
    currentCall: 'unknown',
    selfTestAgeMs: null,
    rows: [
      supported
        ? { key: 'supported_os', status: 'pass' }
        : { key: 'supported_os', status: 'fail', blocker: { code: 'unsupported_platform', action: 'contact_support' } },
      { key: 'adapter_contract', status: 'pass' },
      appReady
        ? { key: 'call_app', status: 'pass' }
        : { key: 'call_app', status: 'fail', blocker: { code: 'native_app_not_ready', action: 'contact_support' } },
    ],
  };
}

function createAutomatedReadiness({ platform, phoneLinkInstalled, probe, audioReady, audioReason = null }) {
  const supported = platform === 'win32';
  const appReady = supported && phoneLinkInstalled === true;
  const phone = probe && typeof probe === 'object' ? probe : null;
  const currentCall = phone?.currentCall === 'busy' ? 'busy' : phone?.currentCall === 'idle' ? 'idle' : 'unknown';
  const connected = phone?.connectedCard === true;
  const pass = (key) => ({ key, status: 'pass' });
  const fail = (key, code = 'readiness_unavailable', action = 'retry_later') => ({ key, status: 'fail', blocker: { code, action } });
  const unknown = (key) => ({ key, status: 'unknown' });
  const boundedAudioReason = WINDOWS_CALL_AUDIO_READINESS_BLOCKER_CODES.includes(audioReason) ? audioReason : null;
  const audioFailureCode = boundedAudioReason || 'audio_route_unavailable';
  const audioFailureAction = boundedAudioReason === 'windows_call_audio_profile_not_selected' ? 'contact_support' : 'retry_later';
  const rows = [
    supported ? pass('supported_os') : fail('supported_os', 'unsupported_platform', 'contact_support'),
    pass('adapter_contract'),
    appReady ? pass('call_app') : fail('call_app', 'native_app_not_ready', 'contact_support'),
    appReady && connected ? pass('call_app_onboarding') : appReady ? fail('call_app_onboarding', 'native_app_onboarding', 'contact_support') : unknown('call_app_onboarding'),
    appReady && connected ? pass('phone_reachability') : appReady ? fail('phone_reachability', 'phone_unreachable', 'retry_later') : unknown('phone_reachability'),
    appReady && connected ? pass('connectivity') : appReady ? fail('connectivity', 'connectivity_unavailable', 'retry_later') : unknown('connectivity'),
    { key: 'accessibility', status: 'not_applicable' },
    phone?.keypad === true ? pass('automation') : fail('automation', 'adapter_unavailable', 'contact_support'),
    audioReady ? pass('microphone') : fail('microphone', boundedAudioReason ? audioFailureCode : 'microphone_permission_required', audioFailureAction),
    audioReady ? pass('output') : fail('output', boundedAudioReason ? audioFailureCode : 'output_permission_required', audioFailureAction),
    audioReady ? pass('capture') : fail('capture', boundedAudioReason ? audioFailureCode : 'capture_permission_required', audioFailureAction),
    audioReady ? pass('audio_route') : fail('audio_route', audioFailureCode, audioFailureAction),
    audioReady ? pass('self_test') : fail('self_test', boundedAudioReason ? audioFailureCode : 'self_test_required', boundedAudioReason ? audioFailureAction : 'run_self_test'),
    currentCall === 'idle' ? pass('current_call') : currentCall === 'busy' ? fail('current_call', 'current_call_busy', 'end_existing_call') : unknown('current_call'),
    appReady && phone?.keypad === true && audioReady
      ? pass('compatibility')
      : fail('compatibility', 'compatibility_not_allowlisted', 'contact_support'),
  ];
  return {
    supportLevel: supported ? 'automated' : 'unsupported',
    dialMode: supported ? 'automated' : 'disabled',
    currentCall,
    // A successful complete probe is the adapter's bounded self-test. The
    // controller adds its own checked-at timestamp and compatibility policy.
    selfTestAgeMs: appReady && phone?.ok === true && audioReady ? 0 : null,
    compatibility: { platform, osBuild: WINDOWS_PHONE_LINK_OS_BUILD, appBuild: WINDOWS_PHONE_LINK_AUTOMATION_BUILD },
    rows,
  };
}

/**
 * Create the bounded Windows Phone Link assisted handoff adapter.
 *
 * `probePhoneLink` is injected in tests and may be replaced by a packaged
 * health check. It returns only a boolean so package/version/process output
 * never becomes a renderer diagnostics channel.
 */
function createWindowsPhoneLinkAssistedAdapter({
  capabilityKey,
  openExternal,
  probePhoneLink = () => runPowerShellProbe(),
  platform = process.platform,
  now = Date.now,
  automatedPhoneEnabled = false,
  phoneAutomation = automatedPhoneEnabled ? createWindowsPhoneAutomationRunner({ platform }) : null,
  audioRoute = null,
} = {}) {
  if (typeof capabilityKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(capabilityKey)) {
    throw new TypeError('The Local Concierge Windows Phone Link capability key is invalid.');
  }
  if (typeof openExternal !== 'function' || typeof probePhoneLink !== 'function' || typeof now !== 'function'
    || (automatedPhoneEnabled && (!phoneAutomation
      || typeof phoneAutomation.probe !== 'function'
      || typeof phoneAutomation.dial !== 'function'
      || typeof phoneAutomation.monitor !== 'function'
      || typeof phoneAutomation.monitorEnd !== 'function'
      || typeof phoneAutomation.hangup !== 'function'
      || typeof phoneAutomation.reconcileIdle !== 'function'
      || typeof phoneAutomation.dispose !== 'function'
      || !audioRoute
      || typeof audioRoute.probe !== 'function'
      || typeof audioRoute.prepare !== 'function'
      || typeof audioRoute.restoreActive !== 'function'))) {
    throw new TypeError('The Local Concierge Windows Phone Link adapter dependencies are invalid.');
  }

  const usedNonces = new Map();
  let activeAutomaticScope = null;
  let activeAutomaticReport = null;
  let activeDialTask = null;
  let activeMonitorTask = null;
  let activeHangupTask = null;
  const readiness = async () => {
    let installed = false;
    try { installed = await probePhoneLink(); } catch { installed = false; }
    if (automatedPhoneEnabled) {
      if (!installed) return createAutomatedReadiness({ platform, phoneLinkInstalled: false, probe: null, audioReady: false });
      let probe = null;
      try { probe = await phoneAutomation.probe(); } catch { probe = null; }
      let audioReady = false;
      let audioReason = null;
      const idleCallProven = probe?.currentCall === 'idle'
        && probe?.state === 'idle'
        && probe?.connectedCard === true;
      if (idleCallProven) {
        try {
          const audioProbe = await audioRoute.probe();
          audioReady = audioProbe?.ready === true;
          audioReason = audioProbe?.reason || null;
        } catch {
          audioReady = false;
          audioReason = 'windows_call_audio_route_probe_failed';
        }
        if (!audioReady && typeof audioRoute.restoreActive === 'function') {
          try { await audioRoute.restoreActive(); } catch { /* fail closed */ }
        }
      }
      return createAutomatedReadiness({ platform, phoneLinkInstalled: true, probe, audioReady, audioReason });
    }
    return createReadiness({ platform, phoneLinkInstalled: installed === true });
  };

  function automaticCommand(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || !hasExactKeys(value, ['protocolVersion', 'operation', 'dialCapability', 'report'])
      || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
      || typeof value.dialCapability !== 'string' || typeof value.report !== 'function'
      || !hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
      adapterError('The local concierge Windows Phone Link dial command is invalid.', 'windows_phone_link_dial_invalid');
    }
    return Object.freeze({ operation: validateOperation(value.operation), dialCapability: value.dialCapability, report: value.report });
  }

  function automaticHangupCommand(value) {
    const reconcileIdleOnly = value?.action === 'reconcile_idle';
    const expected = reconcileIdleOnly
      ? ['protocolVersion', 'operation', 'reason', 'action', 'report']
      : ['protocolVersion', 'operation', 'reason', 'report'];
    if (!value || !hasExactKeys(value, expected) || value.protocolVersion !== LOCAL_CONCIERGE_PROTOCOL_VERSION
      || typeof value.reason !== 'string' || typeof value.report !== 'function'
      || (!reconcileIdleOnly && value.action !== undefined)
      || !hasExactKeys(value.operation, ['operationId', 'campaignId', 'attemptId', 'candidateId'])) {
      adapterError('The local concierge Windows Phone Link hangup command is invalid.', 'windows_phone_link_hangup_invalid');
    }
    return Object.freeze({ ...validateOperation(value.operation), reconcileIdleOnly, report: value.report });
  }

  function sameScope(left, right) {
    return !!left && !!right && left.operationId === right.operationId && left.campaignId === right.campaignId
      && left.attemptId === right.attemptId && left.candidateId === right.candidateId;
  }

  async function dial(command) {
    if (!automatedPhoneEnabled) return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'policy_disabled', action: 'contact_support' } };
    const scope = automaticCommand(command);
    const payload = openSealedCapability({ capabilityKey, dialCapability: scope.dialCapability, operation: scope.operation, now });
    const at = safeNow(now);
    for (const [nonce, expiry] of usedNonces) if (expiry <= at) usedNonces.delete(nonce);
    if (usedNonces.has(payload.nonce)) adapterError('The local concierge Phone Link dial capability was already used.', 'windows_phone_link_capability_replayed');
    usedNonces.set(payload.nonce, new Date(payload.expiresAt).getTime());
    if (activeAutomaticScope) return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'current_call_busy', action: 'end_existing_call' } };
    activeAutomaticScope = Object.freeze({ ...scope.operation });
    activeAutomaticReport = scope.report;
    const task = { abortController: new AbortController(), promise: null };
    task.promise = Promise.resolve().then(() => phoneAutomation.dial(payload.phone, { signal: task.abortController.signal }));
    activeDialTask = task;
    let started;
    try { started = await task.promise; } catch {
      started = task.abortController.signal.aborted ? undefined : null;
    }
    if (activeDialTask === task) activeDialTask = null;
    if (task.abortController.signal.aborted) return undefined;
    if (!activeAutomaticScope || !sameScope(activeAutomaticScope, scope.operation)) return undefined;
    if (!started || started.ok !== true || started.state !== 'dialing') {
      return {
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: automaticDialFailureBlocker(started?.code),
      };
    }
    try { scope.report({ state: 'dialing', evidenceKind: 'dial_requested' }); } catch { /* bookkeeping */ }
    const monitorTask = { abortController: new AbortController(), promise: null };
    const reportVerifiedEnded = async () => {
      let restored = false;
      try { restored = (await audioRoute.restoreActive()) === true; } catch { restored = false; }
      if (!restored) {
        try { scope.report({ state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'audio_route_restore_unverified', action: 'take_over' } }); } catch { /* bookkeeping */ }
        return false;
      }
      try { scope.report({ state: 'ended', evidenceKind: 'idle_observed' }); } catch { /* bookkeeping */ }
      activeAutomaticScope = null;
      activeAutomaticReport = null;
      return true;
    };
    const recoverFromObserverFailure = async () => {
      // A monitor timeout is not proof that the Phone call is idle. Press the
      // fixed native End control once as the bounded safety fallback; leaving
      // the operation merely `unknown` strands both the campaign and the
      // native call interlock until a later manual cleanup.
      if (!activeAutomaticScope || activeAutomaticReport !== scope.report || activeHangupTask) return false;
      let ended;
      try { ended = await phoneAutomation.hangup(); } catch { ended = null; }
      if (!ended || ended.ok !== true || ended.state !== 'ended') return false;
      return reportVerifiedEnded();
    };
    monitorTask.promise = Promise.resolve().then(() => phoneAutomation.monitor({ signal: monitorTask.abortController.signal })).then(async (result) => {
      if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
      if (result?.ok === true && result.state === 'connected') {
        try { scope.report({ state: 'connected', evidenceKind: 'connected_observed' }); } catch { /* bookkeeping */ }
      } else if (result?.ok === true && result.state === 'ended') {
        try { scope.report({ state: 'ended', evidenceKind: 'idle_observed' }); } catch { /* bookkeeping */ }
        activeAutomaticScope = null; activeAutomaticReport = null;
        return;
      } else {
        try { scope.report({ state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'adapter_state_unknown', action: 'take_over' } }); } catch { /* bookkeeping */ }
        return;
      }
      const ended = await phoneAutomation.monitorEnd({ signal: monitorTask.abortController.signal });
      if (!activeAutomaticScope || activeAutomaticReport !== scope.report) return;
      if (ended?.ok === true && ended.state === 'ended') {
        await reportVerifiedEnded();
      } else {
        if (!(await recoverFromObserverFailure())) {
          try { scope.report({ state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'adapter_state_unknown', action: 'take_over' } }); } catch { /* bookkeeping */ }
        }
      }
    }).catch(async () => {
      if (monitorTask.abortController.signal.aborted || !activeAutomaticScope || activeAutomaticReport !== scope.report) return;
      const recovered = await recoverFromObserverFailure();
      if (recovered) return;
      try { scope.report({ state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'adapter_state_unknown', action: 'take_over' } }); } catch { /* bookkeeping */ }
    }).finally(() => { if (activeMonitorTask === monitorTask) activeMonitorTask = null; });
    activeMonitorTask = monitorTask;
    return { state: 'dialing', evidenceKind: 'dial_requested' };
  }

  async function hangup(command) {
    if (!automatedPhoneEnabled) return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'policy_disabled', action: 'contact_support' } };
    const scope = automaticHangupCommand(command);
    if (activeHangupTask && sameScope(activeHangupTask.scope, scope)) return activeHangupTask.promise;
    if (!activeAutomaticScope || !sameScope(activeAutomaticScope, scope)) return { state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'hangup_unverified', action: 'take_over' } };
    const task = { scope, promise: null };
    task.promise = (async () => {
      if (activeMonitorTask) activeMonitorTask.abortController.abort();
      if (activeDialTask) activeDialTask.abortController.abort();
      // The monitor is observation-only and may be blocked in a long UIA
      // wait even after its AbortSignal is set. Never make a user Stop wait for
      // monitorEnd: the exact native End action is the cost-saving operation.
      // Dial input can still mutate the Phone surface, so drain that writer
      // before pressing End, while the monitor finishes in the background.
      if (activeDialTask) await Promise.allSettled([activeDialTask.promise]);
      const result = scope.reconcileIdleOnly ? await phoneAutomation.reconcileIdle() : await phoneAutomation.hangup();
      if (!result || result.ok !== true || result.state !== 'ended') return { state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'hangup_unverified', action: 'take_over' } };
      let restored = false;
      try { restored = (await audioRoute.restoreActive()) === true; } catch { restored = false; }
      if (!restored) return { state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: 'audio_route_restore_unverified', action: 'take_over' } };
      const ended = { state: 'ended', evidenceKind: 'idle_observed' };
      try { scope.report(ended); } catch { /* bookkeeping */ }
      activeAutomaticScope = null; activeAutomaticReport = null;
      return ended;
    })().finally(() => { if (activeHangupTask === task) activeHangupTask = null; });
    activeHangupTask = task;
    return task.promise;
  }

  return Object.freeze({
    id: automatedPhoneEnabled
      ? 'windows-phone-link-automated-dev-v1'
      : 'windows-phone-link-assisted-handoff-v1',
    protocolVersion: LOCAL_CONCIERGE_PROTOCOL_VERSION,
    probe: readiness,
    selfTest: readiness,
    dial,
    async handoff(command) {
      const scope = validateCommand(command);
      const checked = await readiness();
      if (checked.rows.find((row) => row.key === 'supported_os')?.status !== 'pass') {
        return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'unsupported_platform', action: 'contact_support' } };
      }
      if (checked.rows.find((row) => row.key === 'call_app')?.status !== 'pass') {
        return { state: 'blocked', evidenceKind: 'adapter_blocked', blocker: { code: 'native_app_not_ready', action: 'contact_support' } };
      }

      const payload = openSealedCapability({
        capabilityKey,
        dialCapability: scope.dialCapability,
        operation: scope.operation,
        now,
      });
      const expiresAt = new Date(payload.expiresAt).getTime();
      const at = safeNow(now);
      for (const [nonce, expiry] of usedNonces) if (expiry <= at) usedNonces.delete(nonce);
      if (usedNonces.has(payload.nonce)) {
        adapterError('The local concierge Phone Link handoff capability was already used.', 'windows_phone_link_capability_replayed');
      }
      usedNonces.set(payload.nonce, expiresAt);

      // Windows resolves the reviewed tel: request to the user's configured
      // calling surface. The target is never returned to the controller or
      // renderer, and this result is not a dial/connection assertion.
      try {
        await Promise.resolve(openExternal(`tel:${payload.phone}`));
      } catch {
        adapterError('The local concierge Phone Link handoff could not be confirmed.', 'windows_phone_link_handoff_unavailable');
      }
      const observation = Object.freeze({
        state: 'handoff_dispatched',
        evidenceKind: 'external_handoff_requested',
      });
      try { scope.report(observation); } catch { /* controller bookkeeping only */ }
      return observation;
    },
    async hangup(command) {
      return hangup(command);
    },
    dispose: async () => {
      if (activeDialTask) activeDialTask.abortController.abort();
      if (activeMonitorTask) activeMonitorTask.abortController.abort();
      await Promise.allSettled([activeDialTask, activeMonitorTask].filter(Boolean).map((value) => value.promise));
      if (activeHangupTask) await activeHangupTask.promise.catch(() => undefined);
      if (automatedPhoneEnabled) {
        if (typeof audioRoute.dispose === 'function') await audioRoute.dispose().catch(() => undefined);
        else await audioRoute.restoreActive().catch(() => undefined);
        await phoneAutomation.dispose().catch(() => undefined);
      }
      activeAutomaticScope = null;
      activeAutomaticReport = null;
    },
  });
}

const createWindowsPhoneLinkAdapter = createWindowsPhoneLinkAssistedAdapter;

module.exports = {
  WINDOWS_PHONE_LINK_PACKAGE,
  WINDOWS_PHONE_LINK_APP_ID,
  WINDOWS_PHONE_LINK_PROBE_SCRIPT,
  LocalConciergeWindowsAdapterError,
  createWindowsPhoneLinkAssistedAdapter,
  createWindowsPhoneLinkAdapter,
  runPowerShellProbe,
};
