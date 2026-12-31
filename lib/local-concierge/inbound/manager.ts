import { randomUUID } from 'node:crypto';
import { loadSettings, saveSettings, type Settings } from '@/lib/settings';
import {
  localConciergeNativeBridge,
  type LocalConciergeNativeBridge,
  type LocalConciergeNativeCallStatus,
  type LocalConciergeOpaqueOperation,
} from '../native-bridge';
import {
  isTerminalInboundCallStatus,
  resolveInboundCallTransition,
  type InboundCallStatus,
  type InboundCallTransitionEvent,
} from './state-machine';
import {
  recordInboundCallResult,
  type InboundCallResult,
} from '@/lib/voice/inbound-call-result';
import {
  writeInboundCallNote,
  type InboundCallTranscriptEntry,
} from './notes';
import type { InboundCaller } from './caller';

const CONNECTED_STATUS_POLL_MS = 2_000;
const AUDIT_LIMIT = 64;

function waitForConnectedStatusPoll(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, CONNECTED_STATUS_POLL_MS);
    // The observer is a recovery convenience, never a reason for a server
    // process to stay alive after all of its real work has ended.
    timer.unref?.();
  });
}

export interface InboundCallSession {
  id: string;
  status: InboundCallStatus;
  createdAt: string;
  updatedAt: string;
  /** Opaque native scope; never return it to a renderer response. */
  operation: LocalConciergeOpaqueOperation;
  /** Exact renderer origin captured by the authenticated arm mutation. */
  rendererOrigin: string;
  /** One-use host media handoff; never include this in state/audit readback. */
  mediaBootstrap: string | null;
  blocker: 'not_ready' | 'answer_unverified' | 'native_busy' | null;
  /** Read off the banner before answering; null when it could not be read. */
  caller: InboundCaller | null;
}

export interface InboundCallAuditEntry {
  at: string;
  sessionId: string;
  outcome: InboundCallStatus;
  durationSeconds: number;
  notePath: string | null;
}

export interface InboundCallPresentation {
  enabled: boolean;
  armed: boolean;
  ready: boolean | null;
  session: Pick<InboundCallSession, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'blocker'> | null;
  audit: readonly InboundCallAuditEntry[];
}

export interface InboundCallManagerOptions {
  nativeBridge?: LocalConciergeNativeBridge;
  loadSettings?: () => Settings;
  saveSettings?: (settings: Settings) => Settings;
  enabled?: () => boolean;
  now?: () => number;
  randomId?: () => string;
  /**
   * The voice/media owner installs this before the manager is exposed in the
   * runtime. If it is absent, the manager refuses to arm rather than answer a
   * caller into silence.
   */
  canAttachVoice?: () => boolean;
  /** Reads who is ringing. It must run while the banner is still up. */
  identifyCaller?: () => Promise<InboundCaller | null>;
  onConnected?: (session: Readonly<InboundCallSession>) => Promise<{ mediaBootstrap: string }>;
  /** Exact server-owned media/native cleanup after a voice result is accepted. */
  onCompleted?: (
    session: Readonly<InboundCallSession>,
    options: { nativeEndObserved: boolean; operatorConfirmedEnd: boolean },
  ) => Promise<void>;
}

function inboundError(code: 'local_concierge_inbound_not_enabled' | 'local_concierge_inbound_unavailable' | 'local_concierge_inbound_busy'): never {
  throw Object.assign(new Error(code), { code });
}

function iso(now: number): string {
  return new Date(now).toISOString();
}

function publicSession(session: InboundCallSession): InboundCallPresentation['session'] {
  return Object.freeze({
    id: session.id,
    status: session.status,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    blocker: session.blocker,
  });
}

function statusBlocker(status: LocalConciergeNativeCallStatus): InboundCallSession['blocker'] {
  if (status.state === 'blocked' && status.blocker?.code === 'inbound_call_not_ringing') return 'native_busy';
  return 'answer_unverified';
}

/**
 * Server-only owner for the always-armed inbound loop. It does not share
 * campaign persistence, targets, events, or diagnostics. The only durable
 * user decision is the default-false setting; the actual session is process
 * memory so restart never resumes a physical operation.
 */
export class LocalConciergeInboundCallManager {
  private nativeBridge: LocalConciergeNativeBridge | null;
  private readonly readSettings: () => Settings;
  private readonly writeSettings: (settings: Settings) => Settings;
  private readonly enabled: () => boolean;
  private readonly now: () => number;
  private readonly randomId: () => string;
  private readonly canAttachVoice: () => boolean;
  private readonly onConnected: ((session: Readonly<InboundCallSession>) => Promise<{ mediaBootstrap: string }>) | null;
  private readonly onCompleted: (
    (session: Readonly<InboundCallSession>, options: { nativeEndObserved: boolean; operatorConfirmedEnd: boolean }) => Promise<void>
  ) | null;
  private readonly identifyCaller: (() => Promise<InboundCaller | null>) | null;
  private generation = 0;
  private watchRunning = false;
  private readiness: boolean | null = null;
  private session: InboundCallSession | null = null;
  private audit: InboundCallAuditEntry[] = [];

  constructor(options: InboundCallManagerOptions = {}) {
    // Do not parse Electron's per-launch bridge environment while the feature
    // is off. Runtime construction happens for ordinary web-only requests too.
    this.nativeBridge = options.nativeBridge || null;
    this.readSettings = options.loadSettings || loadSettings;
    this.writeSettings = options.saveSettings || saveSettings;
    this.enabled = options.enabled || (() => false);
    this.now = options.now || (() => Date.now());
    this.randomId = options.randomId || randomUUID;
    this.canAttachVoice = options.canAttachVoice || (() => false);
    this.onConnected = options.onConnected || null;
    this.onCompleted = options.onCompleted || null;
    this.identifyCaller = options.identifyCaller || null;
  }

  state(): InboundCallPresentation {
    const armed = this.enabled() && this.readSettings().inboundCallAssistantArmed === true;
    return Object.freeze({
      enabled: this.enabled(),
      armed,
      ready: this.readiness,
      session: this.session ? publicSession(this.session) : null,
      audit: Object.freeze(this.audit.map((entry) => Object.freeze({ ...entry }))),
    });
  }

  async arm(rendererOrigin: string): Promise<InboundCallPresentation> {
    if (!this.enabled()) inboundError('local_concierge_inbound_not_enabled');
    // This is an invariant, not a best-effort renderer hint: answering before
    // the isolated media branch exists would leave a real caller in silence.
    if (!this.canAttachVoice() || !this.onConnected || !this.onCompleted) inboundError('local_concierge_inbound_unavailable');
    if (this.session && !isTerminalInboundCallStatus(this.session.status)) {
      if (this.session.status === 'armed') return this.state();
      inboundError('local_concierge_inbound_busy');
    }
    const current = this.readSettings();
    if (!current.inboundCallAssistantArmed) this.writeSettings({ ...current, inboundCallAssistantArmed: true });
    this.createArmedSession(rendererOrigin);
    this.generation += 1;
    void this.run(this.generation);
    return this.state();
  }

  async disarm(): Promise<InboundCallPresentation> {
    const current = this.readSettings();
    if (current.inboundCallAssistantArmed) this.writeSettings({ ...current, inboundCallAssistantArmed: false });
    this.generation += 1;
    if (this.session?.status === 'armed') this.session = null;
    return this.state();
  }

  /** Called only by the server-held voice completion handoff. */
  async complete(input: {
    sessionId: string;
    result: InboundCallResult;
    transcript: readonly InboundCallTranscriptEntry[];
    /** macOS has already observed this exact Phone operation become idle. */
    nativeEndObserved?: boolean;
    /** The visible renderer operator confirmed the caller had already ended. */
    operatorConfirmedEnd?: boolean;
  }): Promise<InboundCallPresentation> {
    if (!this.session || this.session.id !== input.sessionId || this.session.status !== 'connected') {
      inboundError('local_concierge_inbound_busy');
    }
    const completed = this.session;
    this.transition('begin_wrap_up');
    let notePath: string | null = null;
    try {
      notePath = writeInboundCallNote({
        sessionId: completed.id,
        receivedAt: completed.createdAt,
        completedAt: iso(this.now()),
        result: { ...input.result, callerName: input.result.callerName ?? completed.caller?.name ?? null },
        caller: completed.caller,
        transcript: input.transcript,
      });
    } catch {
      // A note failure must not strand a real caller after the agent said
      // goodbye. The audit records the absent path without carrying content.
      notePath = null;
    }
    try {
      await this.onCompleted?.(
        Object.freeze({ ...completed, operation: completed.operation }),
        {
          nativeEndObserved: input.nativeEndObserved === true,
          operatorConfirmedEnd: input.operatorConfirmedEnd === true,
        },
      );
    } catch {
      if (this.session && !isTerminalInboundCallStatus(this.session.status)) {
        this.transition('fail', 'answer_unverified');
        this.appendAudit(this.session, notePath);
      }
      return this.state();
    }
    this.transition('complete');
    this.appendAudit(this.session, notePath);
    if (this.readSettings().inboundCallAssistantArmed && this.enabled()) this.createArmedSession(completed.rendererOrigin);
    return this.state();
  }

  /** Server-owned fallback when media closes before the agent can produce a result. */
  async abort(sessionId: string): Promise<InboundCallPresentation> {
    if (!this.session || this.session.id !== sessionId || this.session.status !== 'connected') {
      return this.state();
    }
    const result = recordInboundCallResult({
      sessionId,
      outcome: 'caller_hung_up',
      callerName: null,
      callbackNumber: null,
      purpose: 'No verified purpose was recorded.',
      details: [],
      followUps: [],
      urgency: 'routine',
      summary: 'The call ended before Cortex recorded a structured result.',
    });
    return this.complete({ sessionId, result, transcript: [] });
  }

  /**
   * The caller, rather than Cortex, ended the Phone call. macOS does not
   * publish a reliable public Continuity end event, so this must only be
   * reached through the visible renderer confirmation. It never issues a
   * Phone hangup: the media owner only releases its exact retained route.
   */
  async confirmCallerEnded(sessionId: string): Promise<InboundCallPresentation> {
    if (!this.session || this.session.id !== sessionId || this.session.status !== 'connected') {
      return this.state();
    }
    const result = recordInboundCallResult({
      sessionId,
      outcome: 'caller_hung_up',
      callerName: null,
      callbackNumber: null,
      purpose: 'No verified purpose was recorded.',
      details: [],
      followUps: [],
      urgency: 'routine',
      summary: 'The operator confirmed that the caller had ended the Phone call.',
    });
    return this.complete({
      sessionId,
      result,
      transcript: [],
      operatorConfirmedEnd: true,
    });
  }

  /**
   * The macOS controller owns a passive `monitor_end` after it answers. This
   * server-held observer closes the matching voice lease once that controller
   * reports idle, rather than leaving the renderer's last WebRTC state as the
   * sole source of truth for a real caller hang-up.
   */
  private watchConnectedNativeEnd(session: Readonly<InboundCallSession>): void {
    void (async () => {
      while (this.session?.id === session.id && this.session.status === 'connected') {
        try {
          const status = await this.bridge().status();
          const sameOperation = status.operation?.operationId === session.operation.operationId
            && status.operation.campaignId === session.operation.campaignId
            && status.operation.attemptId === session.operation.attemptId
            && status.operation.candidateId === session.operation.candidateId;
          // An `ended` status retains the operation briefly; once the
          // controller releases it, the equivalent terminal proof is idle with
          // no active operation. Never infer termination from an unrelated
          // active/unknown controller status.
          if (
            (sameOperation && status.state === 'ended')
            || (!status.active && status.state === 'idle' && status.operation === null)
          ) {
            const result = recordInboundCallResult({
              sessionId: session.id,
              outcome: 'caller_hung_up',
              callerName: null,
              callbackNumber: null,
              purpose: 'No verified purpose was recorded.',
              details: [],
              followUps: [],
              urgency: 'routine',
              summary: 'The caller ended the Phone call before Cortex recorded a structured result.',
            });
            await this.complete({
              sessionId: session.id,
              result,
              transcript: [],
              nativeEndObserved: true,
            });
            return;
          }
        } catch {
          // The native host can briefly be between monitor snapshots. Preserve
          // the live call and retry; no host error is evidence of a hang-up.
        }
        await waitForConnectedStatusPoll();
      }
    })();
  }

  /** Renderer may poll only an opaque connected identifier. */
  pending(): { sessionId: string; mediaBootstrap: string } | null {
    return this.session?.status === 'connected' && this.session.mediaBootstrap
      ? Object.freeze({ sessionId: this.session.id, mediaBootstrap: this.session.mediaBootstrap })
      : null;
  }

  private createArmedSession(rendererOrigin: string): void {
    const created = this.now();
    const id = `inbound-${this.randomId()}`;
    const operation: LocalConciergeOpaqueOperation = Object.freeze({
      operationId: `inbound-op-${this.randomId()}`,
      campaignId: `inbound-session-${this.randomId()}`,
      attemptId: `inbound-attempt-${this.randomId()}`,
      candidateId: `inbound-caller-${this.randomId()}`,
    });
    this.session = {
      id,
      status: 'armed',
      createdAt: iso(created),
      updatedAt: iso(created),
      operation,
      rendererOrigin,
      mediaBootstrap: null,
      blocker: null,
      caller: null,
    };
  }

  private transition(event: InboundCallTransitionEvent, blocker: InboundCallSession['blocker'] = null): void {
    if (!this.session) return;
    const transition = resolveInboundCallTransition({ status: this.session.status, event });
    this.session = {
      ...this.session,
      status: transition.to,
      updatedAt: iso(this.now()),
      blocker,
    };
  }

  private appendAudit(session: InboundCallSession, notePath: string | null): void {
    const elapsed = Math.max(0, this.now() - Date.parse(session.createdAt));
    this.audit = [...this.audit, Object.freeze({
      at: iso(this.now()),
      sessionId: session.id,
      outcome: session.status,
      durationSeconds: Math.floor(elapsed / 1_000),
      notePath,
    })].slice(-AUDIT_LIMIT);
  }

  private armed(generation: number): boolean {
    return generation === this.generation
      && this.enabled()
      && this.readSettings().inboundCallAssistantArmed === true
      && this.session?.status === 'armed';
  }

  private async run(generation: number): Promise<void> {
    if (this.watchRunning) return;
    this.watchRunning = true;
    try {
      while (this.armed(generation)) {
        let watched: Awaited<ReturnType<LocalConciergeNativeBridge['watchInbound']>>;
        try {
          watched = await this.bridge().watchInbound();
        } catch {
          // A missing or failed native host never causes a speculative answer.
          this.readiness = false;
          continue;
        }
        if (!this.armed(generation) || watched.state !== 'ringing') continue;
        await this.answerRingingSession(generation);
      }
    } finally {
      this.watchRunning = false;
      // A state transition may have completed and re-armed while the previous
      // bounded watch was unwinding. Start exactly one new owner in that case.
      if (this.armed(this.generation)) void this.run(this.generation);
    }
  }

  private async answerRingingSession(generation: number): Promise<void> {
    if (!this.session || !this.armed(generation)) return;
    this.transition('ring_detected');
    if (!this.canAttachVoice() || !this.onConnected) {
      this.transition('miss', 'not_ready');
      this.appendAudit(this.session, null);
      if (this.readSettings().inboundCallAssistantArmed && this.enabled()) this.createArmedSession(this.session.rendererOrigin);
      return;
    }
    if (this.identifyCaller) {
      // A name that cannot be read never keeps the caller waiting or fails.
      const caller = await this.identifyCaller().catch(() => null);
      if (!this.session || generation !== this.generation) return;
      this.session = { ...this.session, caller };
    }
    this.transition('answer_issued');
    try {
      const status = await this.bridge().answer(this.session.operation);
      if (status.state !== 'connected') {
        this.transition('miss', statusBlocker(status));
        this.appendAudit(this.session, null);
        if (this.readSettings().inboundCallAssistantArmed && this.enabled()) this.createArmedSession(this.session.rendererOrigin);
        return;
      }
      this.transition('connected');
      const connected = this.session;
      const media = await this.onConnected(Object.freeze({ ...connected, operation: connected.operation }));
      if (!media || typeof media.mediaBootstrap !== 'string' || !media.mediaBootstrap) throw new Error('Inbound call media was unavailable.');
      if (this.session?.id !== connected.id || this.session.status !== 'connected') return;
      this.session = { ...this.session, mediaBootstrap: media.mediaBootstrap, updatedAt: iso(this.now()) };
      this.watchConnectedNativeEnd(connected);
    } catch {
      if (this.session && !isTerminalInboundCallStatus(this.session.status)) {
        try { await this.bridge().hangup(this.session.operation); } catch { /* native state is reconciled by the controller */ }
        this.transition('fail', 'answer_unverified');
        this.appendAudit(this.session, null);
      }
    }
  }

  private bridge(): LocalConciergeNativeBridge {
    this.nativeBridge ||= localConciergeNativeBridge();
    return this.nativeBridge;
  }
}
