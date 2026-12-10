import type {
  CampaignOwner,
  LocalConciergeAutomaticRealtimePending,
} from './types';

export const LOCAL_CONCIERGE_CONNECTED_MEDIA_WATCHDOG_MS = 30_000;
export const LOCAL_CONCIERGE_AUDIO_ENERGY_WATCHDOG_MS = 20_000;
/** Preserve the established macOS listen-only fallback from `origin/main`. */
export const LOCAL_CONCIERGE_OPENING_OUTPUT_RELEASE_MS = 5_000;
/**
 * Phone Link can leave an outbound call in ringing state longer than the
 * renderer's normal media-start budget. Keep the stricter macOS value, but
 * let the Windows native monitor use the coordinator's 75-second pre-answer
 * window before fail-closed cleanup cancels it.
 */
export const LOCAL_CONCIERGE_WINDOWS_CONNECTED_MEDIA_WATCHDOG_MS = 75_000;
// A single active local call uses this loop only to carry exact host state to
// its already-created renderer client. Keep that handoff below a perceptible
// frame while the native adapter's banner fast path has already done the work.
export const LOCAL_CONCIERGE_SUPERVISOR_POLL_MS = 250;
export const LOCAL_CONCIERGE_SUPERVISOR_RETRY_INITIAL_MS = 1_000;
export const LOCAL_CONCIERGE_SUPERVISOR_RETRY_MAX_MS = 15_000;
/**
 * Discovery-only cadence, used whenever no call is active. The 4 Hz loop above
 * exists for the active-call state handoff, not for noticing a new campaign —
 * holding it while idle costs a request every 250ms for the whole life of the
 * renderer. A dial has seconds of ring time before media must attach (and its
 * own 30s attach watchdog), so discovery can afford this without eating into
 * the media-start window. `begin()` claims a task synchronously, so the loop is
 * back at the fast cadence on the very next tick after a campaign appears.
 */
export const LOCAL_CONCIERGE_SUPERVISOR_IDLE_POLL_MS = 2_000;
export const LOCAL_CONCIERGE_GOODBYE_TAIL_MS = 1_200;

export function isBusinessCallUserTurnDone(raw: string): boolean {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return false;
    const event = value as { type?: unknown; turn?: unknown };
    if (event.type !== 'turn.done' || !event.turn || typeof event.turn !== 'object') return false;
    return (event.turn as { role?: unknown }).role === 'user';
  } catch {
    return false;
  }
}

export interface LocalConciergeSupervisorMediaClient {
  setInputMuted(muted: boolean): void;
  setOutputMuted(muted: boolean): void;
  requestBusinessCallOpening(): Promise<void>;
  destroy(): Promise<void>;
}

export interface LocalConciergeSupervisorStartHandlers {
  connected(): void;
  /**
   * A content-free completion edge for the first callee speech, delivered by
   * the supported V3 WebRTC `oai-events` stream. It preserves the macOS
   * `origin/main` output gate; on Windows it is observational because native
   * connection proof and the server-owned opening already control output.
  */
  firstCalleeSpeech(): Promise<void>;
  /** Windows-only model/WebRTC output-energy observation. */
  outputAudioEnergyObserved(): void;
  /** Inbound-only content-free edge after the fixed disclosure turn ends. */
  openingCompleted(): void;
  connectionFailed(): void;
  completed(): void;
}

export interface LocalConciergeBusinessRealtimeSupervisorPort {
  listPending(): Promise<LocalConciergeAutomaticRealtimePending[]>;
  reportMediaState?(
    pending: LocalConciergeAutomaticRealtimePending,
    state: 'media_connected' | 'audio_active' | 'output_energy' | 'disclosure_complete',
  ): Promise<void>;
  start(
    pending: LocalConciergeAutomaticRealtimePending,
    handlers: LocalConciergeSupervisorStartHandlers,
    signal: AbortSignal,
  ): Promise<LocalConciergeSupervisorMediaClient>;
  calleeSpeechObserved(pending: LocalConciergeAutomaticRealtimePending): Promise<void>;
  failAndHangup(pending: LocalConciergeAutomaticRealtimePending): Promise<{
    status: 'completed' | 'failed' | 'recovery_required';
  }>;
  /**
   * Legacy verifier seam. The supervisor no longer calls it: the server-held
   * agent result tool owns normal coordinator/native completion.
   */
  completeAndHangup?(pending: LocalConciergeAutomaticRealtimePending): Promise<void>;
  stopForTakeover(pending: LocalConciergeAutomaticRealtimePending): Promise<void>;
}

export type LocalConciergeSupervisorPhase =
  | 'starting'
  | 'listen_only'
  | 'active'
  | 'finalizing'
  | 'cleaning_up'
  | 'completed'
  | 'failed'
  | 'cleanup_unverified'
  | 'taken_over';

export interface LocalConciergeSupervisorPresentation {
  owner: CampaignOwner;
  campaignId: string;
  phase: LocalConciergeSupervisorPhase;
  message: string | null;
  notice?: LocalConciergeSupervisorNotice;
}

export interface LocalConciergeSupervisorNotice {
  kind: 'permission_required';
  phonePlatform: 'windows';
}

export interface LocalConciergeBusinessRealtimeSupervisorOptions {
  now?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  watchdogMs?: number;
  pollMs?: number;
  retryInitialMs?: number;
  retryMaxMs?: number;
  idlePollMs?: number;
  goodbyeTailMs?: number;
  /** macOS-only; set to 0 to require the raw first-callee edge. */
  openingOutputReleaseMs?: number;
}

interface ActiveTask {
  key: string;
  pending: LocalConciergeAutomaticRealtimePending;
  controller: AbortController;
  client: LocalConciergeSupervisorMediaClient | null;
  mediaConnected: boolean;
  /** Monotonic one-bit host confirmation from the pending-feed poll. */
  nativeConnected: boolean;
  calleeSpeechAcknowledged: boolean;
  /** macOS sink may be released without claiming that the callee spoke. */
  openingOutputReleased: boolean;
  /** Windows sends exactly one server-owned opening after native connection. */
  openingResponseRequested: boolean;
  calleeSpeechPromise: Promise<void> | null;
  openingResponsePromise: Promise<void> | null;
  settling: boolean;
  watchdog: unknown | null;
  openingOutputRelease: unknown | null;
  audioWatchdog: unknown | null;
  mediaStateReported: boolean;
  audioActiveReported: boolean;
  outputEnergyReported: boolean;
  openingCompleted: boolean;
}

function watchdogMsForPending(pending: LocalConciergeAutomaticRealtimePending): number {
  return pending.phonePlatform === 'windows'
    ? LOCAL_CONCIERGE_WINDOWS_CONNECTED_MEDIA_WATCHDOG_MS
    : LOCAL_CONCIERGE_CONNECTED_MEDIA_WATCHDOG_MS;
}

function usesWindowsRealtimeSupervisorFlow(
  pending: LocalConciergeAutomaticRealtimePending,
): boolean {
  return pending.phonePlatform === 'windows';
}

/**
 * Windows may project the call-audio phase as active before the asynchronous
 * first-callee acknowledgement returns because output-energy reporting is
 * independent. macOS retains the origin/main active-muted acknowledgement
 * gate.
 */
export function isLocalConciergeCalleeSpeechAcknowledgementValid(
  pending: LocalConciergeAutomaticRealtimePending,
  callAudioState: unknown,
): boolean {
  return callAudioState === 'active_muted'
    || (usesWindowsRealtimeSupervisorFlow(pending) && callAudioState === 'active');
}

export function localConciergeAutomaticRealtimeKey(owner: CampaignOwner, campaignId: string): string {
  return `${owner.provider}\u0000${owner.sessionId}\u0000${campaignId}`;
}

function sameOwner(left: CampaignOwner, right: CampaignOwner): boolean {
  return left.provider === right.provider && left.sessionId === right.sessionId;
}

const MEDIA_ROUTE_PHASES = new Set([
  'bootstrap', 'origin', 'devices', 'capture', 'output', 'devicechange', 'capability',
]);

const TERMINAL_DISCOVERY_ERROR_CODES = new Set([
  'local_concierge_renderer_forbidden',
  'local_concierge_renderer_not_enabled',
  'local_concierge_direct_call_not_enabled',
  'local_concierge_macos_handoff_not_enabled',
  'local_concierge_business_realtime_not_enabled',
  'local_concierge_inbound_not_enabled',
]);

function localConciergeSupervisorErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function isTerminalDiscoveryError(error: unknown): boolean {
  return TERMINAL_DISCOVERY_ERROR_CODES.has(localConciergeSupervisorErrorCode(error) || '');
}

/** Preserve only the call-media phase allowlist; never reflect device/error text. */
export function localConciergeSupervisorStartFailureMessage(error: unknown): string {
  const candidate = error && typeof error === 'object'
    ? error as { code?: unknown; phase?: unknown }
    : null;
  if (candidate?.code !== 'call_media_route_unavailable'
    || typeof candidate.phase !== 'string'
    || !MEDIA_ROUTE_PHASES.has(candidate.phase)) {
    return 'Cortex could not start the isolated AI call-audio route.';
  }
  switch (candidate.phase) {
    case 'devices':
      return 'Cortex could not resolve the sealed call-audio devices.';
    case 'capture':
      return 'Cortex could not open the sealed call-capture input.';
    case 'output':
      return 'Cortex could not select the sealed AI voice output.';
    case 'devicechange':
      return 'The sealed call-audio device route changed during startup.';
    default:
      return 'Cortex rejected the sealed call-audio start proof.';
  }
}

function failureCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const value = error as { code?: unknown; message?: unknown };
  if (typeof value.code === 'string') return value.code;
  return typeof value.message === 'string' ? value.message : null;
}

/**
 * Keep the renderer notice coarse and safe. Native audio diagnostics stay in
 * the bounded host/readiness surfaces; the popup only tells the user that a
 * required permission or call-audio setup step was not approved.
 */
export function localConciergeSupervisorStartFailureNotice(
  error: unknown,
  phonePlatform: LocalConciergeAutomaticRealtimePending['phonePlatform'],
): LocalConciergeSupervisorNotice | null {
  // The recovery popup was introduced for the Windows Phone Link/VoiceMeeter
  // setup path. macOS keeps the non-visual `origin/main` failure behavior.
  if (phonePlatform !== 'windows') return null;
  const code = failureCode(error);
  if (code === 'business_call_microphone_permission_required'
    || code === 'business_call_windows_audio_not_ready') {
    return { kind: 'permission_required', phonePlatform: 'windows' };
  }
  if (code !== 'call_media_route_unavailable') return null;
  const candidate = error as { phase?: unknown };
  return typeof candidate.phase === 'string' && MEDIA_ROUTE_PHASES.has(candidate.phase)
    ? { kind: 'permission_required', phonePlatform: 'windows' }
    : null;
}

/**
 * One renderer-process owner for automatic business-call WebRTC. The host
 * feed is already process-local and exact-owner-bound; this class adds a
 * second single-flight edge so React remounts/poll overlap cannot consume a
 * one-use media bootstrap twice.
 */
export class LocalConciergeBusinessRealtimeSupervisor {
  private readonly setTimer: (callback: () => void, delayMs: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;
  private readonly watchdogMs: number | null;
  private readonly pollMs: number;
  private readonly retryInitialMs: number;
  private readonly retryMaxMs: number;
  private readonly idlePollMs: number;
  private readonly goodbyeTailMs: number;
  private readonly openingOutputReleaseMs: number;
  private readonly claimed = new Set<string>();
  private readonly presentations = new Map<string, LocalConciergeSupervisorPresentation>();
  private readonly listeners = new Set<() => void>();
  private latestPresentationValue: LocalConciergeSupervisorPresentation | null = null;
  private active: ActiveTask | null = null;
  private polling = false;
  private pollInFlight = false;
  private pollTimer: unknown | null = null;
  private pollFailureCount = 0;
  private versionValue = 0;

  constructor(
    private readonly port: LocalConciergeBusinessRealtimeSupervisorPort,
    options: LocalConciergeBusinessRealtimeSupervisorOptions = {},
  ) {
    this.setTimer = options.setTimer || ((callback, delayMs) => window.setTimeout(callback, delayMs));
    this.clearTimer = options.clearTimer || ((timer) => window.clearTimeout(timer as number));
    // An explicit option is a test/operator override. Otherwise select the
    // platform-specific bounded pre-answer budget from the exact host feed.
    this.watchdogMs = options.watchdogMs ?? null;
    this.pollMs = options.pollMs ?? LOCAL_CONCIERGE_SUPERVISOR_POLL_MS;
    this.retryInitialMs = options.retryInitialMs ?? LOCAL_CONCIERGE_SUPERVISOR_RETRY_INITIAL_MS;
    this.retryMaxMs = Math.max(this.retryInitialMs, options.retryMaxMs ?? LOCAL_CONCIERGE_SUPERVISOR_RETRY_MAX_MS);
    this.idlePollMs = options.idlePollMs ?? LOCAL_CONCIERGE_SUPERVISOR_IDLE_POLL_MS;
    this.goodbyeTailMs = options.goodbyeTailMs ?? LOCAL_CONCIERGE_GOODBYE_TAIL_MS;
    this.openingOutputReleaseMs = options.openingOutputReleaseMs
      ?? LOCAL_CONCIERGE_OPENING_OUTPUT_RELEASE_MS;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  version = (): number => this.versionValue;

  presentation(owner: CampaignOwner, campaignId: string): LocalConciergeSupervisorPresentation | null {
    return this.presentations.get(localConciergeAutomaticRealtimeKey(owner, campaignId)) || null;
  }

  latestPresentation = (): LocalConciergeSupervisorPresentation | null => this.latestPresentationValue;

  start(): void {
    if (this.polling) return;
    this.polling = true;
    this.pollFailureCount = 0;
    void this.pollOnce();
  }

  /** Test/lifecycle seam. Active physical-call cleanup must use takeover/fail. */
  stopPolling(): void {
    this.polling = false;
    if (this.pollTimer !== null) this.clearTimer(this.pollTimer);
    this.pollTimer = null;
  }

  async pollOnce(): Promise<void> {
    if (this.pollInFlight) return;
    this.pollInFlight = true;
    let nextPollMs = this.pollMs;
    try {
      const pending = await this.port.listPending();
      this.pollFailureCount = 0;
      if (this.active) {
        const task = this.active;
        const latest = pending.find((item) => (
          localConciergeAutomaticRealtimeKey(item.owner, item.campaignId) === task.key
        ));
        if (!latest && !task.settling) {
          void this.removeAfterHostOmission(task);
        } else if (latest) {
          this.observePending(task, latest);
        }
      } else {
        const candidate = [...pending]
          .sort((left, right) => left.dialStartedAt.localeCompare(right.dialStartedAt))
          .find((item) => !this.claimed.has(localConciergeAutomaticRealtimeKey(item.owner, item.campaignId)));
        if (candidate) void this.begin(candidate);
      }
      // Discovery-only ticks back off to the idle cadence. `begin()` claims its
      // task synchronously, so a call started on this very tick is already
      // visible and keeps the sub-frame handoff cadence.
      nextPollMs = this.active ? this.pollMs : this.idlePollMs;
    } catch (error) {
      if (isTerminalDiscoveryError(error)) {
        // A stale renderer or disabled feature cannot recover through polling.
        // Stop the loop so an update cannot produce a perpetual 403 storm.
        this.polling = false;
      } else {
        // Network/503 failures are recoverable, but should not compete with
        // the renderer or Next reload at 250ms forever.
        nextPollMs = Math.min(
          this.retryMaxMs,
          this.retryInitialMs * (2 ** Math.min(this.pollFailureCount, 30)),
        );
        this.pollFailureCount += 1;
      }
    } finally {
      this.pollInFlight = false;
      if (this.polling) {
        // A recoverable failure keeps its backoff; a healthy tick uses the
        // active-call or idle cadence chosen above.
        this.pollTimer = this.setTimer(() => void this.pollOnce(), nextPollMs);
      }
    }
  }

  async requestTakeover(owner: CampaignOwner, campaignId: string): Promise<boolean> {
    const task = this.active;
    if (!task
      || task.pending.campaignId !== campaignId
      || !sameOwner(task.pending.owner, owner)
      || task.settling) return false;
    task.settling = true;
    task.controller.abort();
    this.clearWatchdog(task);
    await this.muteAndDestroy(task);
    this.publish(task, 'cleaning_up', null);
    try {
      await this.port.stopForTakeover(task.pending);
      this.publish(task, 'taken_over', null);
    } catch {
      this.publish(task, 'cleanup_unverified', 'Cortex muted AI locally but could not verify server media cleanup. Keep control in Phone.');
    } finally {
      if (this.active === task) this.active = null;
    }
    return true;
  }

  private async begin(pending: LocalConciergeAutomaticRealtimePending): Promise<void> {
    const key = localConciergeAutomaticRealtimeKey(pending.owner, pending.campaignId);
    if (this.active || this.claimed.has(key)) return;
    this.claimed.add(key);
    const task: ActiveTask = {
      key,
      pending,
      controller: new AbortController(),
      client: null,
      mediaConnected: false,
      nativeConnected: pending.nativeConnected === true,
      calleeSpeechAcknowledged: false,
      openingOutputReleased: false,
      openingResponseRequested: false,
      calleeSpeechPromise: null,
      openingResponsePromise: null,
      settling: false,
      watchdog: null,
      openingOutputRelease: null,
      audioWatchdog: null,
      mediaStateReported: false,
      audioActiveReported: false,
      outputEnergyReported: false,
      openingCompleted: false,
    };
    this.active = task;
    this.publish(task, 'starting', null);

    // Phone automation can spend much of the dial lifetime reaching this
    // renderer. Give the actual media attach its own bounded window instead of
    // subtracting time elapsed before the renderer could begin the start.
    task.watchdog = this.setTimer(() => {
      void this.fail(task, 'Cortex did not attach AI call audio before the connected-call deadline.');
    }, this.watchdogMs ?? watchdogMsForPending(pending));

    try {
      const client = await this.port.start(pending, {
        connected: () => this.markConnected(task),
        firstCalleeSpeech: () => this.acknowledgeFirstCalleeSpeech(task),
        outputAudioEnergyObserved: () => this.outputAudioEnergyObserved(task),
        openingCompleted: () => this.openingCompleted(task),
        // A transport failure is safety cleanup, never a semantic call end.
        // The voice agent alone requests a normal Phone hangup through its
        // result tool.
        connectionFailed: () => void this.fail(task, 'The AI call-audio connection was lost before the voice agent completed the call.'),
        completed: () => {
          void this.complete(task);
        },
      }, task.controller.signal);
      if (task.settling || this.active !== task) {
        client.setInputMuted(true);
        client.setOutputMuted(true);
        await client.destroy().catch(() => {});
        return;
      }
      task.client = client;
      this.applyAudioGate(task);
    } catch (error) {
      await this.fail(
        task,
        localConciergeSupervisorStartFailureMessage(error),
        localConciergeSupervisorStartFailureNotice(error, task.pending.phonePlatform),
      );
    }
  }

  private markConnected(task: ActiveTask): void {
    if (task.settling || this.active !== task) return;
    task.mediaConnected = true;
    if (usesWindowsRealtimeSupervisorFlow(task.pending) && !task.mediaStateReported) {
      task.mediaStateReported = true;
      void this.port.reportMediaState?.(task.pending, 'media_connected')?.catch(() => {});
    }
    this.applyAudioGate(task);
  }

  /**
   * Keep the prewarmed Realtime peer physically silent until the pending-feed
   * has carried the exact native Phone connected observation. The client is
   * explicitly muted even before its WebRTC callback in case a client factory
   * returns earlier than the peer-connected notification.
   */
  private applyAudioGate(task: ActiveTask): void {
    if (task.settling || this.active !== task || !task.client) return;
    if (!task.mediaConnected || !task.nativeConnected) {
      task.client.setInputMuted(true);
      task.client.setOutputMuted(true);
      this.publish(task, 'starting', null);
      return;
    }
    this.clearWatchdog(task);
    const inbound = task.pending.callKind === 'windows-inbound';
    task.client.setInputMuted(inbound && !(task.openingCompleted && task.outputEnergyReported));
    if (!usesWindowsRealtimeSupervisorFlow(task.pending)) {
      // macOS preserves the `origin/main` listen-only gate: VAD/first-callee
      // evidence releases the sink, with the existing bounded output-only
      // fallback. It does not use the Windows connected-opening or energy
      // proof path.
      task.client.setOutputMuted(!task.calleeSpeechAcknowledged && !task.openingOutputReleased);
      this.publish(task, task.calleeSpeechAcknowledged ? 'active' : 'listen_only', null);
      if (!task.calleeSpeechAcknowledged && !task.openingOutputReleased) {
        this.armOpeningOutputRelease(task);
      }
      return;
    }
    // Native connection is the answer proof. Release the exact sink now and
    // ask the server-owned speech session to start its fixed opening; no
    // callee transcript is required to break the old silent-answer deadlock.
    task.client.setOutputMuted(false);
    this.publish(task, 'active', null);
    if (!task.audioActiveReported) {
      task.audioActiveReported = true;
      void this.port.reportMediaState?.(task.pending, 'audio_active')?.catch(() => {});
    }
    if (!task.openingResponseRequested) {
      task.openingResponseRequested = true;
      const openingResponse = task.client.requestBusinessCallOpening();
      // Windows proves that the model's remote audio produced energy after the
      // opening was requested. macOS retains its original listen-only path.
      task.audioWatchdog = this.setTimer(() => {
        void this.fail(task, 'media-leg-timeout: Cortex did not detect AI voice energy reaching the active phone call before the audio-proof deadline.');
      }, LOCAL_CONCIERGE_AUDIO_ENERGY_WATCHDOG_MS);
      task.openingResponsePromise = openingResponse.catch(() => {
        void this.fail(task, 'Cortex could not start the approved opening for the connected Phone call.');
      });
    }
  }

  private armOpeningOutputRelease(task: ActiveTask): void {
    if (task.openingOutputRelease !== null || this.openingOutputReleaseMs <= 0) return;
    task.openingOutputRelease = this.setTimer(() => {
      task.openingOutputRelease = null;
      this.releaseOpeningOutput(task);
    }, this.openingOutputReleaseMs);
  }

  private releaseOpeningOutput(task: ActiveTask): void {
    if (task.settling
      || this.active !== task
      || !task.client
      || !task.mediaConnected
      || !task.nativeConnected
      || task.calleeSpeechAcknowledged
      || task.openingOutputReleased
      || usesWindowsRealtimeSupervisorFlow(task.pending)) return;
    task.openingOutputReleased = true;
    task.client.setOutputMuted(false);
    this.publish(task, 'listen_only', null);
  }

  /** macOS has no native answer proof, so first callee speech is the opening edge. */
  private requestMacosOpening(task: ActiveTask): void {
    if (task.settling || this.active !== task || !task.client || task.openingResponseRequested) return;
    task.openingResponseRequested = true;
    task.openingResponsePromise = task.client.requestBusinessCallOpening().catch(() => {
      void this.fail(task, 'Cortex could not start the approved opening for the connected Phone call.');
    });
  }

  private clearOpeningOutputRelease(task: ActiveTask): void {
    if (task.openingOutputRelease === null) return;
    this.clearTimer(task.openingOutputRelease);
    task.openingOutputRelease = null;
  }

  private outputAudioEnergyObserved(task: ActiveTask): void {
    if (task.settling
      || this.active !== task
      || !usesWindowsRealtimeSupervisorFlow(task.pending)) return;
    if (task.audioWatchdog !== null) this.clearTimer(task.audioWatchdog);
    task.audioWatchdog = null;
    if (!task.outputEnergyReported) {
      task.outputEnergyReported = true;
      void this.port.reportMediaState?.(task.pending, 'output_energy')?.catch(() => {});
    }
    this.applyAudioGate(task);
  }

  private openingCompleted(task: ActiveTask): void {
    if (task.settling || this.active !== task || task.pending.callKind !== 'windows-inbound' || task.openingCompleted) return;
    task.openingCompleted = true;
    void this.port.reportMediaState?.(task.pending, 'disclosure_complete')?.catch(() => {});
    this.applyAudioGate(task);
  }

  private acknowledgeFirstCalleeSpeech(task: ActiveTask): Promise<void> {
    if (task.calleeSpeechPromise) return task.calleeSpeechPromise;
    // Both normalized and raw V3 user-turn paths reach this one callback. A
    // pre-answer ringback classification is intentionally a no-op: never queue
    // it for later, because it must not become an answer-triggered disclosure.
    if (task.settling || this.active !== task || !task.mediaConnected || !task.nativeConnected) {
      return Promise.resolve();
    }
    task.calleeSpeechPromise = (async () => {
      try {
        await this.port.calleeSpeechObserved(task.pending);
        if (task.settling || this.active !== task) {
          throw new Error('local_concierge_callee_speech_not_ready');
        }
        task.calleeSpeechAcknowledged = true;
        if (!usesWindowsRealtimeSupervisorFlow(task.pending)) {
          task.client?.setOutputMuted(false);
          this.clearOpeningOutputRelease(task);
          // Any reply to the callee's first words was spoken while the sink
          // was muted and never reached the call. Ask for the fixed opening
          // now, or the agent waits for the callee to speak again (~15 s).
          this.requestMacosOpening(task);
        }
        // On Windows this callback only records the first remote speech edge;
        // native connection already released the sink and triggered opening.
        this.publish(task, 'active', null);
        // The acknowledgement has no authority to end the call; normal
        // completion comes exclusively from the voice agent's result-tool
        // event.
      } catch (error) {
        await this.fail(task, 'Cortex could not bind the first callee speech to this exact call.');
        throw error;
      }
    })();
    return task.calleeSpeechPromise;
  }

  /** Carry the one-bit native connection gate forward across renderer polls. */
  private observePending(task: ActiveTask, pending: LocalConciergeAutomaticRealtimePending): void {
    if (task.settling || this.active !== task) return;
    task.pending = pending;
    if (!task.nativeConnected && pending.nativeConnected === true) {
      task.nativeConnected = true;
      this.applyAudioGate(task);
    }
  }

  private async complete(task: ActiveTask): Promise<void> {
    if (task.settling || this.active !== task) return;
    task.settling = true;
    this.clearWatchdog(task);
    this.clearOpeningOutputRelease(task);
    this.publish(task, 'finalizing', null);
    if (this.goodbyeTailMs > 0) {
      await new Promise<void>((resolve) => this.setTimer(resolve, this.goodbyeTailMs));
    }
    // The server session that accepted the agent's result tool owns the exact
    // coordinator/native hangup. This event is renderer teardown only: a
    // stalled event reader must not be able to strand an agent-completed call.
    await this.muteAndDestroy(task);
    try {
      this.publish(task, 'completed', null);
      if (this.active === task) this.active = null;
    } catch {
      task.settling = false;
      await this.fail(task, 'Cortex could not verify final media teardown.');
    }
  }

  private async fail(
    task: ActiveTask,
    message: string,
    notice: LocalConciergeSupervisorNotice | null = null,
  ): Promise<void> {
    if (task.settling || this.active !== task) return;
    task.settling = true;
    task.controller.abort();
    this.clearWatchdog(task);
    this.clearOpeningOutputRelease(task);
    await this.muteAndDestroy(task);
    this.publish(task, 'cleaning_up', message);
    try {
      const result = await this.port.failAndHangup(task.pending);
      if (result.status === 'completed') {
        this.publish(task, 'completed', null);
      } else if (result.status === 'failed'
        || (result.status === 'recovery_required' && notice)) {
        this.publish(task, 'failed', message, notice);
      } else {
        this.publish(task, 'cleanup_unverified', 'Cortex muted AI locally but could not verify Phone/media cleanup. Inspect Phone before retrying.');
      }
    } catch {
      this.publish(task, 'cleanup_unverified', 'Cortex muted AI locally but could not verify Phone/media cleanup. Inspect Phone before retrying.');
    } finally {
      if (this.active === task) this.active = null;
    }
  }

  private async removeAfterHostOmission(task: ActiveTask): Promise<void> {
    if (task.settling || this.active !== task) return;
    task.settling = true;
    task.controller.abort();
    this.clearWatchdog(task);
    this.clearOpeningOutputRelease(task);
    await this.muteAndDestroy(task);
    this.publish(task, 'cleaning_up', null);
    try {
      // A successful feed omission means the process-local brief/attempt is
      // gone (terminal native result, recovery, or process-boundary loss).
      // The exact active host route remains stop-capable even after terminal
      // campaign state, so tear it down rather than orphaning renderer media.
      await this.port.stopForTakeover(task.pending);
      this.publish(task, 'failed', 'The Phone attempt ended or recovered; Cortex closed its local call audio.');
    } catch {
      this.publish(task, 'cleanup_unverified', 'Cortex muted AI locally but could not verify server media cleanup. Keep control in Phone.');
    } finally {
      if (this.active === task) this.active = null;
    }
  }

  private clearWatchdog(task: ActiveTask): void {
    if (task.watchdog !== null) this.clearTimer(task.watchdog);
    task.watchdog = null;
    if (task.audioWatchdog !== null) this.clearTimer(task.audioWatchdog);
    task.audioWatchdog = null;
  }

  private async muteAndDestroy(task: ActiveTask): Promise<void> {
    const client = task.client;
    task.client = null;
    if (!client) return;
    client.setInputMuted(true);
    client.setOutputMuted(true);
    await client.destroy().catch(() => {});
  }

  private publish(
    task: ActiveTask,
    phase: LocalConciergeSupervisorPhase,
    message: string | null,
    notice?: LocalConciergeSupervisorNotice | null,
  ): void {
    const presentation: LocalConciergeSupervisorPresentation = {
      owner: { ...task.pending.owner },
      campaignId: task.pending.campaignId,
      phase,
      message,
      ...(notice ? { notice } : {}),
    };
    this.presentations.set(task.key, presentation);
    this.latestPresentationValue = presentation;
    this.versionValue += 1;
    for (const listener of this.listeners) listener();
  }
}
