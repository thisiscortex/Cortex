'use strict';

const fsDefault = require('node:fs');
const { randomBytes } = require('node:crypto');

const PREANSWER_TIMEOUT_MS = 30_000;
const MAX_CALL_MS = 10 * 60_000;
const WATCHER_RECOVERY_BASE_MS = 1_000;
const WATCHER_RECOVERY_MAX_MS = 30_000;
const WATCHER_READY_TIMEOUT_MS = 10_000;
const CONNECTED_END_RECHECK_MS = 3_000;
const MEDIA_STATES = new Set(['media_connected', 'audio_active', 'output_energy', 'disclosure_complete']);
const WATCHER_RESTART_CODES = new Set(['phone_inbound_watcher_stopped', 'phone_inbound_watcher_unavailable']);

function opaque(prefix) {
  return `${prefix}-${randomBytes(12).toString('hex')}`;
}

function createWindowsInboundRuntime({
  platform = process.platform,
  stateStore,
  watcher,
  controller,
  phoneAutomation,
  audioRoute,
  mediaWindow,
  readinessProbe = async () => ({ ready: true }),
  notifyNoteSaved = () => {},
  auditPath,
  fs = fsDefault,
  now = Date.now,
  notifyState = () => {},
} = {}) {
  if (!stateStore || !watcher || !controller || !phoneAutomation || !audioRoute || !mediaWindow
    || typeof phoneAutomation.answerInbound !== 'function'
    || typeof phoneAutomation.observeInbound !== 'function'
    || typeof readinessProbe !== 'function' || typeof notifyNoteSaved !== 'function'
    || typeof auditPath !== 'string' || typeof now !== 'function' || typeof notifyState !== 'function') {
    throw new TypeError('The Windows inbound runtime dependencies are invalid.');
  }
  let enabled = false;
  let service = 'disabled';
  let readiness = 'unknown';
  let blockerCode = null;
  let current = null;
  let sawIdle = false;
  let ringClaimed = false;
  let priorWatcherState = null;
  let disposed = false;
  let paused = false;
  let unsubscribe = null;
  let recoveryTimer = null;
  let recoveryAttempt = 0;
  let watcherReadyTimer = null;
  const noteEligible = new Map();

  function audit(status, call = current, extra = {}) {
    try {
      fs.mkdirSync(require('node:path').dirname(auditPath), { recursive: true, mode: 0o700 });
      fs.appendFileSync(auditPath, `${JSON.stringify({
        at: new Date(now()).toISOString(),
        platform: 'windows',
        sessionId: call?.id || null,
        status,
        durationSeconds: call?.connectedAt ? Math.max(0, Math.min(3600, Math.floor((now() - call.connectedAt) / 1000))) : 0,
        ...extra,
      })}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch { }
  }

  function state() {
    return Object.freeze({
      platform: 'windows',
      available: platform === 'win32',
      enabled,
      service,
      readiness,
      activeCall: !!current,
      callPhase: current?.phase || null,
      ...(blockerCode ? { blockerCode } : {}),
    });
  }

  function changed() {
    try { notifyState(state()); } catch { }
  }

  function setService(nextService, nextReadiness, code = null) {
    service = nextService;
    readiness = nextReadiness;
    blockerCode = code;
    changed();
  }

  function operationFor(id) {
    return Object.freeze({
      operationId: `inbound-${id}`,
      campaignId: id,
      attemptId: `attempt-${id}`,
      candidateId: `ring-${id}`,
    });
  }

  function clearTimers(call) {
    if (call?.preanswerTimer) clearTimeout(call.preanswerTimer);
    if (call?.callTimer) clearTimeout(call.callTimer);
    if (call?.nativeIdleTimer) clearTimeout(call.nativeIdleTimer);
    if (call) {
      call.preanswerTimer = null;
      call.callTimer = null;
      call.nativeIdleTimer = null;
      call.nativeIdleChecking = false;
    }
  }

  function clearRecoveryTimer() {
    if (recoveryTimer) clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }

  function clearWatcherReadyTimer() {
    if (watcherReadyTimer) clearTimeout(watcherReadyTimer);
    watcherReadyTimer = null;
  }

  function scheduleWatcherRecovery(code, force = false) {
    if ((!force && !WATCHER_RESTART_CODES.has(code)) || recoveryTimer || !enabled || paused || disposed) return;
    const delay = Math.min(WATCHER_RECOVERY_MAX_MS, WATCHER_RECOVERY_BASE_MS * (2 ** Math.min(recoveryAttempt, 5)));
    recoveryAttempt += 1;
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      if (!enabled || paused || disposed) return;
      void startWatching();
    }, delay);
  }

  async function restoreAudio() {
    try { return (await audioRoute.restoreActive()) === true; } catch { return false; }
  }

  async function finish(call, { status, hangup = false, unknown = false } = {}) {
    if (!call || current !== call || call.finishing) return;
    call.finishing = true;
    clearTimers(call);
    call.phase = 'ending';
    changed();
    let idle = !hangup;
    if (hangup) {
      try {
        const ended = await phoneAutomation.hangup();
        idle = ended?.ok === true && ended.state === 'ended';
      } catch { idle = false; }
    }
    const restored = await restoreAudio();
    // A successful native hangup is the idle proof needed to resolve an
    // earlier ambiguous answer result. Unknown is retained only when cleanup
    // did not perform (or could not verify) that native mutation.
    const cleanupVerified = idle && restored && (!unknown || hangup);
    const cleanupBlocker = !idle
      ? 'hangup_unverified'
      : !restored
        ? 'windows_call_audio_route_restore_failed'
        : 'adapter_state_unknown';
    try {
      controller.reportInbound(call.operation, cleanupVerified
        ? { state: 'ended', evidenceKind: 'idle_observed' }
        : { state: 'unknown', evidenceKind: 'adapter_state_unknown', blocker: { code: cleanupBlocker, action: 'take_over' } });
    } catch { }
    audit(status || (cleanupVerified ? 'ended' : 'recovery_required'), call, { cleanup: cleanupVerified ? 'verified' : 'recovery_required' });
    if (status === 'completed' && cleanupVerified) noteEligible.set(call.id, now() + 2 * 60_000);
    current = null;
    if (!enabled) {
      mediaWindow.destroy();
      setService('disabled', 'unknown');
    } else if (paused) {
      setService('recovering', 'not_ready', blockerCode || 'windows_inbound_lifecycle_pause');
    } else if (cleanupVerified) {
      setService('watching', 'ready');
    } else {
      setService('recovering', 'not_ready', cleanupBlocker);
    }
  }

  async function answer(call) {
    if (!call || current !== call || call.finishing || !enabled || call.phase !== 'preparing_media'
      || call.mediaState !== 'media_connected' || priorWatcherState !== 'incoming') return;
    // The pre-answer watchdog only covers media preparation. Once the native
    // answer action starts, let that action's own timeout report the real
    // failure instead of racing it with a misleading missed-media status.
    if (call.preanswerTimer) clearTimeout(call.preanswerTimer);
    call.preanswerTimer = null;
    call.phase = 'answering';
    changed();
    try {
      controller.reportInbound(call.operation, { state: 'ringing', evidenceKind: 'ringing_observed' }, { nativeActionStarted: true });
      const result = await phoneAutomation.answerInbound();
      if (current !== call || call.finishing) return;
      if (result?.ok !== true || result.state !== 'connected' || result.proof !== 'windows_calls_talking') {
        await finish(call, result?.state === 'ended'
          ? { status: 'missed_during_answer' }
          : { status: 'answer_unverified', hangup: true, unknown: true });
        return;
      }
      controller.reportInbound(call.operation, { state: 'connected', evidenceKind: 'connected_observed' }, { nativeActionStarted: true });
      call.nativeConnected = true;
      call.connectedAt = now();
      call.phase = 'connected';
      if (call.preanswerTimer) clearTimeout(call.preanswerTimer);
      call.preanswerTimer = null;
      call.callTimer = setTimeout(() => { void finish(call, { status: 'maximum_duration', hangup: true }); }, MAX_CALL_MS);
      changed();
    } catch {
      await finish(call, { status: 'answer_failed', hangup: true, unknown: true });
    }
  }

  async function beginIncoming(sequence) {
    if (!enabled || current || ringClaimed || disposed || priorWatcherState !== 'incoming') return;
    const id = opaque('winin');
    const operation = operationFor(id);
    try { controller.reserveInbound(operation); } catch { return; }
    // Claim the physical ring only after the shared call interlock accepts it.
    // If reservation is temporarily busy, a later watcher heartbeat may retry;
    // after acceptance, no heartbeat may create a second attempt until idle.
    ringClaimed = true;
    const call = {
      id,
      operation,
      ringSequence: sequence,
      phase: 'preparing_media',
      nativeConnected: false,
      mediaState: null,
      startedAt: now(),
      connectedAt: null,
      finishing: false,
      preanswerTimer: null,
      callTimer: null,
      nativeIdleTimer: null,
      nativeIdleChecking: false,
    };
    current = call;
    changed();
    call.preanswerTimer = setTimeout(() => { void finish(call, { status: 'missed_media_timeout' }); }, PREANSWER_TIMEOUT_MS);
    try {
      const lease = await audioRoute.prepare();
      if (!lease || current !== call || !enabled || priorWatcherState !== 'incoming') {
        await finish(call, { status: 'missed_audio_not_ready' });
        return;
      }
      await mediaWindow.ensure();
    } catch {
      await finish(call, { status: 'missed_media_unavailable' });
    }
  }

  function scheduleConnectedEndCheck(call) {
    if (!call || current !== call || call.finishing || !call.nativeConnected
      || priorWatcherState !== 'idle' || call.nativeIdleTimer || call.nativeIdleChecking) return;
    call.nativeIdleTimer = setTimeout(() => {
      call.nativeIdleTimer = null;
      void confirmConnectedEnd(call);
    }, CONNECTED_END_RECHECK_MS);
  }

  async function confirmConnectedEnd(call) {
    if (!call || current !== call || call.finishing || !call.nativeConnected
      || priorWatcherState !== 'idle' || call.nativeIdleChecking) return;
    call.nativeIdleChecking = true;
    let retainedCall = null;
    try { retainedCall = await phoneAutomation.observeInbound(); } catch { }
    call.nativeIdleChecking = false;
    if (current !== call || call.finishing || priorWatcherState !== 'idle') return;
    if (retainedCall?.ok === true && retainedCall.state === 'ended') {
      await finish(call, { status: 'caller_hung_up' });
      return;
    }
    // Default-line enumeration can temporarily lose a live Bluetooth call.
    // Missing or ambiguous retained-object evidence must preserve media; only
    // an exact ended result has authority to tear down the connected agent.
    scheduleConnectedEndCheck(call);
  }

  function observe(observation) {
    if (!enabled || paused || disposed) return;
    priorWatcherState = observation.state;
    clearWatcherReadyTimer();
    if (observation.state === 'idle') {
      sawIdle = true;
      // Accepting the toast removes it before Phone Link necessarily exposes
      // its connected-call controls. Keep the physical ring claimed while the
      // one native answer action is in flight so this transition cannot end
      // the call attempt or admit the same ring a second time.
      if (!current) ringClaimed = false;
    }
    if (observation.state === 'degraded') {
      const code = observation.code || 'phone_inbound_watcher_failed';
      setService('enabled_not_ready', 'not_ready', code);
      scheduleWatcherRecovery(code);
      if (current) void finish(current, { status: 'watcher_lost', hangup: current.nativeConnected, unknown: current.nativeConnected });
      return;
    }
    recoveryAttempt = 0;
    clearRecoveryTimer();
    if (current) {
      if (observation.state !== 'idle' && current.nativeIdleTimer) {
        clearTimeout(current.nativeIdleTimer);
        current.nativeIdleTimer = null;
      }
      if (observation.state === 'idle' && current.phase !== 'answering') {
        if (!current.nativeConnected) {
          void finish(current, { status: 'missed' });
        } else if (!current.nativeIdleTimer && !current.nativeIdleChecking) {
          void confirmConnectedEnd(current);
        }
      }
      return;
    }
    if (enabled && observation.state !== 'degraded') setService('watching', 'ready');
    if (enabled && sawIdle && !ringClaimed && observation.state === 'incoming') {
      void beginIncoming(observation.sequence);
    }
  }

  async function startWatching() {
    if (disposed || platform !== 'win32') return state();
    setService('starting', 'unknown');
    paused = false;
    sawIdle = false;
    ringClaimed = false;
    priorWatcherState = null;
    clearRecoveryTimer();
    clearWatcherReadyTimer();
    let readiness;
    try { readiness = await readinessProbe(); } catch { readiness = null; }
    if (!readiness?.ready) {
      const code = typeof readiness?.code === 'string' && /^[a-z0-9_]{1,80}$/.test(readiness.code)
        ? readiness.code
        : 'windows_inbound_readiness_unavailable';
      setService('enabled_not_ready', 'not_ready', code);
      scheduleWatcherRecovery(code, true);
      return state();
    }
    if (!unsubscribe) unsubscribe = watcher.subscribe(observe);
    try {
      watcher.start();
      watcherReadyTimer = setTimeout(() => {
        watcherReadyTimer = null;
        if (!enabled || paused || disposed || priorWatcherState !== null) return;
        watcher.stop();
        setService('enabled_not_ready', 'not_ready', 'phone_inbound_watcher_unavailable');
        scheduleWatcherRecovery('phone_inbound_watcher_unavailable');
      }, WATCHER_READY_TIMEOUT_MS);
    } catch {
      setService('enabled_not_ready', 'not_ready', 'phone_inbound_watcher_unavailable');
    }
    return state();
  }

  async function initialize() {
    const persisted = stateStore.read();
    enabled = platform === 'win32' && persisted.enabled === true;
    if (stateStore.wasCorrupt()) {
      setService('disabled', 'not_ready', 'windows_inbound_state_recovered');
      return state();
    }
    return enabled ? startWatching() : state();
  }

  async function enable() {
    if (platform !== 'win32') return state();
    enabled = true;
    stateStore.write(true);
    return startWatching();
  }

  async function disable() {
    enabled = false;
    paused = false;
    stateStore.write(false);
    setService('stopping', 'unknown');
    watcher.stop();
    clearRecoveryTimer();
    clearWatcherReadyTimer();
    recoveryAttempt = 0;
    sawIdle = false;
    ringClaimed = false;
    priorWatcherState = null;
    if (current && !current.nativeConnected) await finish(current, { status: 'disabled_before_answer' });
    if (!current) mediaWindow.destroy();
    setService(current ? 'stopping' : 'disabled', 'unknown');
    return state();
  }

  function pending() {
    if (!current || current.finishing) return [];
    return [Object.freeze({
      owner: Object.freeze({ provider: 'codex', sessionId: current.id }),
      campaignId: current.id,
      phonePlatform: 'windows',
      callKind: 'windows-inbound',
      dialStartedAt: new Date(current.startedAt).toISOString(),
      nativeConnected: current.nativeConnected,
    })];
  }

  async function reportMediaState(input) {
    if (!input || typeof input !== 'object' || Object.keys(input).sort().join(',') !== 'sessionId,state'
      || typeof input.sessionId !== 'string' || !MEDIA_STATES.has(input.state)
      || !current || current.id !== input.sessionId || current.finishing) throw new Error('windows_inbound_session_unavailable');
    current.mediaState = input.state;
    if (input.state === 'disclosure_complete') current.phase = 'conversing';
    changed();
    if (input.state === 'media_connected') await answer(current);
    return state();
  }

  async function complete(input) {
    if (!input || typeof input !== 'object' || Object.keys(input).join(',') !== 'sessionId'
      || !current || input.sessionId !== current.id) throw new Error('windows_inbound_session_unavailable');
    await finish(current, { status: 'completed', hangup: true });
    return state();
  }

  function noteSaved(input) {
    if (!input || typeof input !== 'object' || Object.keys(input).sort().join(',') !== 'noteId,sessionId'
      || typeof input.sessionId !== 'string' || typeof input.noteId !== 'string'
      || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.sessionId)
      || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.md$/.test(input.noteId)) throw new Error('windows_inbound_note_unavailable');
    for (const [sessionId, expiresAt] of noteEligible) if (expiresAt <= now()) noteEligible.delete(sessionId);
    if (!noteEligible.delete(input.sessionId)) throw new Error('windows_inbound_note_unavailable');
    audit('note_saved', { id: input.sessionId, connectedAt: null }, { noteId: input.noteId });
    try { notifyNoteSaved(); } catch { }
    return state();
  }

  async function end(input) {
    if (!input || typeof input !== 'object' || Object.keys(input).join(',') !== 'sessionId'
      || !current || input.sessionId !== current.id) throw new Error('windows_inbound_session_unavailable');
    await finish(current, { status: 'user_ended', hangup: current.nativeConnected });
    return state();
  }

  async function rendererLost() {
    if (current) await finish(current, { status: 'media_renderer_lost', hangup: current.nativeConnected, unknown: current.nativeConnected });
    else if (enabled) setService('recovering', 'not_ready', 'windows_inbound_media_renderer_lost');
  }

  async function pause(reason = 'lifecycle_pause') {
    if (!enabled) return state();
    paused = true;
    watcher.stop();
    clearRecoveryTimer();
    clearWatcherReadyTimer();
    sawIdle = false;
    ringClaimed = false;
    priorWatcherState = null;
    setService('recovering', 'not_ready', reason);
    if (current) await finish(current, { status: reason, hangup: current.nativeConnected, unknown: current.nativeConnected });
    return state();
  }

  async function resume() {
    if (!enabled || disposed || current) return state();
    paused = false;
    return startWatching();
  }

  async function endActive() {
    if (!current) return state();
    return end({ sessionId: current.id });
  }

  async function dispose() {
    disposed = true;
    enabled = false;
    watcher.stop();
    clearRecoveryTimer();
    clearWatcherReadyTimer();
    unsubscribe?.();
    unsubscribe = null;
    if (current) await finish(current, { status: 'app_quit', hangup: current.nativeConnected });
    mediaWindow.destroy();
    noteEligible.clear();
  }

  return Object.freeze({ initialize, enable, disable, state, pending, reportMediaState, complete, noteSaved, end, endActive, pause, resume, rendererLost, dispose });
}

module.exports = { createWindowsInboundRuntime, MEDIA_STATES };
