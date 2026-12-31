'use client';

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, PhoneCall, AlertTriangle, ExternalLink, FileText, FolderOpen, X } from 'lucide-react';
import { createCallVoiceClient, type CallVoiceClient } from '@/lib/voice/call-voice-client';
import {
  LocalConciergeBusinessRealtimeSupervisor,
  isBusinessCallUserTurnDone,
  isLocalConciergeCalleeSpeechAcknowledgementValid,
  isTerminalDiscoveryError,
  type LocalConciergeBusinessRealtimeSupervisorPort,
} from '@/lib/local-concierge/business-realtime-supervisor';
import type {
  CampaignOwner,
  LocalConciergeAutomaticRealtimePending,
} from '@/lib/local-concierge/types';
import { WINDOWS_INBOUND_ENABLE_DISCLOSURE } from '@/lib/local-concierge/inbound/windows/disclosure';
import setupStyles from './settings/call-assistant-settings.module.css';
import { useTranslations } from 'next-intl';
import OutboundCallHistory from './OutboundCallHistory';
import { SectionFeatureIcon, featuredSection } from '../sidebar-section/SectionFeatureIcon';

const UI_HEADER = 'x-cortex-local-concierge-ui';
const INBOUND_CALL_ENDED_EVENT = 'cortex-inbound-call-ended';

function ownerQuery(owner: CampaignOwner): string {
  return new URLSearchParams({ provider: owner.provider, sessionId: owner.sessionId }).toString();
}

function campaignPath(pending: LocalConciergeAutomaticRealtimePending, action: string): string {
  return `/api/local-concierge/campaigns/${encodeURIComponent(pending.campaignId)}/${action}?${ownerQuery(pending.owner)}`;
}

async function responseJson(response: Response): Promise<Record<string, unknown>> {
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error('Local Concierge renderer operation failed.'), {
      code: value && typeof value === 'object' && typeof (value as { code?: unknown }).code === 'string'
        ? (value as { code: string }).code
        : 'local_concierge_renderer_internal',
    });
  }
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

async function mutation(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return responseJson(await fetch(path, {
    method: 'POST',
    headers: {
      [UI_HEADER]: '1',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  }));
}

async function emptyMutation(path: string): Promise<Record<string, unknown>> {
  return mutation(path, {});
}

const port: LocalConciergeBusinessRealtimeSupervisorPort = {
  async listPending() {
    const body = await responseJson(await fetch('/api/local-concierge/business-realtime/pending', {
      headers: { [UI_HEADER]: '1' },
      cache: 'no-store',
    }));
    return Array.isArray(body.pending)
      ? body.pending as LocalConciergeAutomaticRealtimePending[]
      : [];
  },

  voiceReady(pending) {
    const nativeApi = window as typeof window & {
      claudeSessions?: { localConciergeVoiceReady?: (campaignId: string) => void };
    };
    nativeApi.claudeSessions?.localConciergeVoiceReady?.(pending.campaignId);
  },

  async reportMediaState(pending, state) {
    await mutation(campaignPath(pending, 'report-media-state'), { state });
  },

  async start(pending, handlers, signal) {
    const usesWindowsCallFlow = pending.phonePlatform === 'windows';
    const nativeApi = window as typeof window & {
      claudeSessions?: {
        ensureMicrophone?: () => Promise<'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'>;
        checkLocalConciergeWindowsCallAudio?: () => Promise<boolean>;
      };
    };
    const microphoneAccess = await nativeApi.claudeSessions?.ensureMicrophone?.();
    if (microphoneAccess !== 'granted') {
      throw new Error('business_call_microphone_permission_required');
    }
    const windowsAudioProbe = nativeApi.claudeSessions?.checkLocalConciergeWindowsCallAudio;
    if (usesWindowsCallFlow && windowsAudioProbe && !(await windowsAudioProbe())) {
      throw new Error('business_call_windows_audio_not_ready');
    }

    const result = await responseJson(await fetch(
      campaignPath(pending, 'start-ai-before-answer'),
      {
        method: 'POST',
        headers: {
          [UI_HEADER]: '1',
          'content-type': 'application/json',
        },
        body: '{}',
        cache: 'no-store',
        signal,
      },
    ));
    const callAudio = result.callAudio as { state?: unknown } | undefined;
    if (callAudio?.state !== 'active_muted' || typeof result.mediaBootstrap !== 'string') {
      throw new Error('business_call_media_unavailable');
    }

    let openingTurnPending = false;
    const realtime = await createCallVoiceClient({
      // The start bearer is bound to these exact owner fields. The isolated
      // business-call route ignores renderer cwd/slug/voice and chooses its own
      // empty speech cwd and server-approved voice.
      sessionId: pending.owner.sessionId,
      provider: pending.owner.provider,
      cwd: '',
      slug: '',
      voice: '',
      permissionMode: 'plan',
      voiceFilter: 'off',
      computerControl: false,
      obsidian: false,
      capforge: false,
      cortexBuilder: false,
      inputMuted: true,
      outputMuted: true,
      signal,
    }, {
      onConnected: handlers.connected,
      onConnectionFailed: handlers.connectionFailed,
      ...(usesWindowsCallFlow
        ? { onOutputAudioEnergyObserved: handlers.outputAudioEnergyObserved }
        : {}),
      onEvent: (event) => {
        if ((event.type === 'business_call_completed' && event.campaignId === pending.campaignId)
          || (usesWindowsCallFlow && event.type === 'inbound_call_completed' && event.campaignId === pending.campaignId)) {
          handlers.completed();
          return;
        }
        // Retain this normalized compatibility edge, but do not require it:
        // the live V3 transport delivers the first user-turn completion on
        // oai-events below. Only role/type reaches the acknowledgement.
        if (event.type === 'transcript_done' && event.role === 'user') {
          if (openingTurnPending) {
            openingTurnPending = false;
            return;
          }
          void handlers.firstCalleeSpeech().catch(() => {});
        }
      },
      onRealtimeEvent: (raw) => {
        // The server-owned opening trigger is appended as a synthetic user
        // turn so the speech model can produce its localized disclosure. Do
        // not mistake that transport turn for callee speech; the next real
        // user turn remains the observational acknowledgement edge.
        if (openingTurnPending && isBusinessCallUserTurnDone(raw)) {
          openingTurnPending = false;
          return;
        }
        // The raw V3 channel never decides whether a conversation is
        // complete: the voice agent does that through its result tool.
        if (isBusinessCallUserTurnDone(raw)) {
          void handlers.firstCalleeSpeech().catch(() => {});
        }
      },
    }, result.mediaBootstrap, pending.campaignId);

    return {
      setInputMuted: (muted) => realtime.setInputMuted(muted),
      setOutputMuted: (muted) => realtime.setOutputMuted(muted),
      requestBusinessCallOpening: async () => {
        openingTurnPending = true;
        try {
          await realtime.requestBusinessCallOpening();
        } catch (error) {
          openingTurnPending = false;
          throw error;
        }
      },
      destroy: () => {
        const destroyed = realtime.destroy();
        void realtime.callRecording().then((audio) => audio && fetch(
          `/api/local-concierge/outbound/recording?campaignId=${encodeURIComponent(pending.campaignId)}`,
          { method: 'POST', headers: { [UI_HEADER]: '1', 'content-type': 'audio/webm' }, body: audio },
        )).catch(() => {});
        return destroyed;
      },
    };
  },

  async calleeSpeechObserved(pending) {
    const body = await emptyMutation(campaignPath(pending, 'acknowledge-callee-speech'));
    const campaign = body.campaign as { id?: unknown } | undefined;
    const callAudio = body.callAudio as { state?: unknown } | undefined;
    if (campaign?.id !== pending.campaignId
      || !isLocalConciergeCalleeSpeechAcknowledgementValid(pending, callAudio?.state)) {
      throw new Error('business_call_callee_speech_acknowledgement_unavailable');
    }
  },

  async failAndHangup(pending) {
    const body = await emptyMutation(campaignPath(pending, 'fail-auto-ai-start'));
    const status = (body.campaign as { status?: unknown } | undefined)?.status;
    if (status === 'confirmed' || status === 'exhausted') {
      // The watchdog route first checks whether the isolated voice agent had
      // already recorded its exact result. A late event-stream edge therefore
      // finalizes through the agent-owned completion path, never by inventing
      // a host result.
      return { status: 'completed' as const };
    }
    if (status !== 'failed' && status !== 'recovery_required') {
      throw new Error('local_concierge_business_realtime_cleanup_unverified');
    }
    return { status };
  },

  async stopForTakeover(pending) {
    await emptyMutation(campaignPath(pending, 'stop-ai'));
  },
};

const SUPERVISOR_KEY = '__cortexLocalConciergeRealtimeRendererSupervisor';
const supervisorRoot = globalThis as typeof globalThis & {
  [SUPERVISOR_KEY]?: LocalConciergeBusinessRealtimeSupervisor;
};
// Fast Refresh can evaluate this module again without tearing down the old
// renderer realm. Reuse the one process-local owner so an old poller cannot
// race a new module instance for the one-use media bootstrap.
const supervisor = supervisorRoot[SUPERVISOR_KEY]
  || (supervisorRoot[SUPERVISOR_KEY] = new LocalConciergeBusinessRealtimeSupervisor(port));

interface InboundState {
  platform: 'macos' | 'windows';
  installed: boolean;
  enabled: boolean;
  armed: boolean;
  ready: boolean | null;
  activeCall: boolean;
  statusLabel: string;
  session: { id: string; status: string } | null;
}

interface InboundCallNoteHistoryItem {
  fileName: string;
  path: string;
  updatedAt: string;
}

interface InboundCallNoteHistoryDetail {
  fileName: string;
  updatedAt: string;
  content: string;
}

function inboundState(value: Record<string, unknown>): InboundState | null {
  const inbound = value.inbound;
  if (!inbound || typeof inbound !== 'object' || Array.isArray(inbound)) return null;
  const item = inbound as Record<string, unknown>;
  const session = item.session && typeof item.session === 'object' && typeof (item.session as { id?: unknown }).id === 'string'
    ? { id: (item.session as { id: string }).id, status: typeof (item.session as { status?: unknown }).status === 'string' ? (item.session as { status: string }).status : 'unknown' }
    : null;
  const armed = item.armed === true;
  return {
    platform: 'macos',
    installed: item.installed === true,
    enabled: item.enabled === true,
    armed,
    ready: item.ready === true ? true : item.ready === false ? false : null,
    activeCall: session?.status === 'connected',
    statusLabel: session?.status === 'connected' ? 'Live call connected' : armed ? 'Armed for calls' : 'Off',
    session,
  };
}

function windowsInboundState(value: Record<string, unknown>): InboundState | null {
  const services: Record<string, string> = {
    disabled: 'Off',
    starting: 'Starting Call Assistant…',
    watching: 'Watching Phone Link for calls',
    enabled_not_ready: 'On, but not ready',
    stopping: 'Turning off…',
    recovering: 'Recovering Call Assistant',
  };
  if (value.platform !== 'windows' || typeof value.available !== 'boolean' || typeof value.enabled !== 'boolean'
    || typeof value.activeCall !== 'boolean' || typeof value.service !== 'string'
    || !Object.prototype.hasOwnProperty.call(services, value.service)) return null;
  const callPhase = typeof value.callPhase === 'string' ? value.callPhase : null;
  const phaseLabels: Record<string, string> = {
    preparing_media: 'Preparing incoming call',
    answering: 'Answering incoming call',
    connected: 'Live call connected',
    conversing: 'AI is handling a call',
    ending: 'Ending incoming call…',
  };
  return {
    platform: 'windows',
    installed: value.available,
    enabled: value.available,
    armed: value.enabled,
    ready: value.readiness === 'ready' ? true : value.readiness === 'not_ready' ? false : null,
    activeCall: value.activeCall,
    statusLabel: value.activeCall && callPhase && phaseLabels[callPhase]
      ? phaseLabels[callPhase]
      : services[value.service],
    session: null,
  };
}

function inboundCallHistory(value: Record<string, unknown>): readonly InboundCallNoteHistoryItem[] {
  if (!Array.isArray(value.notes)) return [];
  return value.notes.flatMap((note) => {
    if (!note || typeof note !== 'object' || Array.isArray(note)) return [];
    const item = note as Record<string, unknown>;
    if (typeof item.fileName !== 'string' || typeof item.path !== 'string' || typeof item.updatedAt !== 'string') return [];
    return [{ fileName: item.fileName, path: item.path, updatedAt: item.updatedAt }];
  });
}

function inboundCallHistoryDetail(value: Record<string, unknown>): InboundCallNoteHistoryDetail | null {
  const note = value.note;
  if (!note || typeof note !== 'object' || Array.isArray(note)) return null;
  const item = note as Record<string, unknown>;
  if (typeof item.fileName !== 'string' || typeof item.updatedAt !== 'string' || typeof item.content !== 'string') {
    return null;
  }
  return { fileName: item.fileName, updatedAt: item.updatedAt, content: item.content };
}

function inboundMarkdownInline(value: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const token = /(\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^\s)]+)\))/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = token.exec(value))) {
    if (match.index > cursor) nodes.push(value.slice(cursor, match.index));
    if (match[2] !== undefined) {
      nodes.push(<strong key={`bold-${match.index}`}>{match[2]}</strong>);
    } else {
      let href: URL | null = null;
      try { href = new URL(match[4]); } catch { /* rendered as source text below */ }
      if (href && (href.protocol === 'https:' || href.protocol === 'http:' || href.protocol === 'mailto:')) {
        nodes.push(
          <a key={`link-${match.index}`} href={href.toString()} target="_blank" rel="noreferrer">
            {match[3]}
          </a>,
        );
      } else {
        nodes.push(match[1]);
      }
    }
    cursor = token.lastIndex;
  }
  if (cursor < value.length) nodes.push(value.slice(cursor));
  return nodes;
}

/**
 * Small, deliberately safe renderer for the note format written above. It
 * uses React text nodes throughout, so a hand-edited note cannot execute HTML
 * or scripts in the Cortex renderer.
 */
function InboundCallHistoryMarkdown({ content }: { content: string }) {
  const ui = useTranslations('interfaceLabels');
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let line = 0;
  let key = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      const metadata = lines.slice(1, end).flatMap((entry) => {
        const delimiter = entry.indexOf(':');
        return delimiter > 0 ? [{ label: entry.slice(0, delimiter), value: entry.slice(delimiter + 1).trim() }] : [];
      });
      if (metadata.length) {
        blocks.push(
          <section className="inbound-call-history-frontmatter" key={`frontmatter-${key++}`} aria-label={ui('callMetadata')}>
            <dl>
              {metadata.map((entry) => (
                <div key={entry.label}>
                  <dt>{entry.label.replace(/_/g, ' ')}</dt>
                  <dd>{entry.value}</dd>
                </div>
              ))}
            </dl>
          </section>,
        );
      }
      line = end + 1;
    }
  }
  while (line < lines.length) {
    const current = lines[line];
    if (!current.trim()) {
      line += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(current);
    if (heading) {
      const Tag = (`h${heading[1].length}` as 'h1' | 'h2' | 'h3');
      blocks.push(<Tag key={`heading-${key++}`}>{inboundMarkdownInline(heading[2])}</Tag>);
      line += 1;
      continue;
    }
    if (current.startsWith('```')) {
      const code: string[] = [];
      line += 1;
      while (line < lines.length && !lines[line].startsWith('```')) code.push(lines[line++]);
      if (line < lines.length) line += 1;
      blocks.push(<pre className="inbound-call-history-code" key={`code-${key++}`}><code>{code.join('\n')}</code></pre>);
      continue;
    }
    const list = /^-\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(current);
    if (list) {
      const entries: Array<{ checked: boolean | null; text: string }> = [];
      while (line < lines.length) {
        const item = /^-\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(lines[line]);
        if (!item) break;
        entries.push({ checked: item[1] === undefined ? null : item[1].toLowerCase() === 'x', text: item[2] });
        line += 1;
      }
      blocks.push(
        <ul className="inbound-call-history-markdown-list" key={`list-${key++}`}>
          {entries.map((entry, index) => (
            <li key={index}>
              {entry.checked !== null && <input type="checkbox" checked={entry.checked} readOnly aria-label={entry.checked ? ui('completed') : ui('notCompleted')} />}
              {inboundMarkdownInline(entry.text)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }
    const paragraph: string[] = [];
    while (line < lines.length && lines[line].trim()
      && !/^(#{1,3})\s+/.test(lines[line])
      && !lines[line].startsWith('```')
      && !/^-\s+/.test(lines[line])) {
      paragraph.push(lines[line].trim());
      line += 1;
    }
    blocks.push(<p key={`paragraph-${key++}`}>{inboundMarkdownInline(paragraph.join(' '))}</p>);
  }
  return <article className="inbound-call-history-markdown">{blocks}</article>;
}

const INBOUND_RENDERER_OWNER_KEY = '__cortexInboundCallRendererOwner';
const inboundRendererRoot = globalThis as typeof globalThis & {
  [INBOUND_RENDERER_OWNER_KEY]?: { started: boolean };
};

async function inboundGet(path: string): Promise<Record<string, unknown>> {
  return responseJson(await fetch(path, { headers: { [UI_HEADER]: '1' }, cache: 'no-store' }));
}

/** Renderer owner for a connected inbound session. It never creates a prompt,
 * chooses a device, or completes a call: all three are server-held. */
function useInboundCallMedia(): void {
  useEffect(() => {
    const owner = inboundRendererRoot[INBOUND_RENDERER_OWNER_KEY]
      || (inboundRendererRoot[INBOUND_RENDERER_OWNER_KEY] = { started: false });
    if (owner.started) return;
    owner.started = true;
    let stopped = false;
    let activeSessionId: string | null = null;
    let activeClient: CallVoiceClient | null = null;
    let watchdog: number | null = null;
    let timer: number | null = null;
    const claimed = new Set<string>();

    const clearActive = () => {
      if (watchdog !== null) window.clearTimeout(watchdog);
      watchdog = null;
      activeClient = null;
      activeSessionId = null;
    };
    const abort = async (sessionId: string) => {
      const client = activeClient;
      activeClient = null;
      client?.setInputMuted(true);
      client?.setOutputMuted(true);
      await client?.destroy().catch(() => {});
      await mutation('/api/local-concierge/inbound/abort', { sessionId }).catch(() => {});
      clearActive();
    };
    const releaseAfterCallerEnd = (event: Event) => {
      const sessionId = (event as CustomEvent<{ sessionId?: unknown }>).detail?.sessionId;
      if (typeof sessionId !== 'string' || sessionId !== activeSessionId) return;
      const client = activeClient;
      activeClient = null;
      client?.setInputMuted(true);
      client?.setOutputMuted(true);
      void client?.destroy().catch(() => {});
      clearActive();
    };
    window.addEventListener(INBOUND_CALL_ENDED_EVENT, releaseAfterCallerEnd);
    const start = async (pending: { sessionId: string; mediaBootstrap: string }) => {
      if (activeSessionId || claimed.has(pending.sessionId)) return;
      claimed.add(pending.sessionId);
      activeSessionId = pending.sessionId;
      let completed = false;
      watchdog = window.setTimeout(() => {
        if (!completed) void abort(pending.sessionId);
      }, 30_000);
      try {
        const realtime = await createCallVoiceClient({
          sessionId: pending.sessionId,
          provider: 'codex',
          cwd: '',
          slug: '',
          voice: '',
          permissionMode: 'plan',
          voiceFilter: 'off',
          computerControl: false,
          obsidian: false,
          capforge: false,
          cortexBuilder: false,
          inputMuted: false,
          outputMuted: false,
        }, {
          onConnected: () => {
            if (watchdog !== null) window.clearTimeout(watchdog);
            watchdog = null;
          },
          onConnectionFailed: () => {
            // The native Phone call is already answered. Do not turn a delayed
            // WebRTC state callback into a local hang-up; the client remains
            // available to finish connecting and the server owns completion.
          },
          onEvent: (event) => {
            if (event.type === 'inbound_call_completed') {
              completed = true;
              if (watchdog !== null) window.clearTimeout(watchdog);
              watchdog = null;
              void activeClient?.destroy().catch(() => {});
              clearActive();
            }
          },
          onRealtimeEvent: () => {},
        }, pending.mediaBootstrap, pending.sessionId);
        if (stopped || activeSessionId !== pending.sessionId) {
          await realtime.destroy().catch(() => {});
          return;
        }
        activeClient = realtime;
        // `createBusinessCall` has a complete local route and accepted remote
        // SDP at this point. Inbound calls explicitly enable both directions
        // immediately instead of waiting for a later connection-state event.
        if (watchdog !== null) window.clearTimeout(watchdog);
        watchdog = null;
        realtime.setInputMuted(false);
        realtime.setOutputMuted(false);
        await realtime.requestBusinessCallOpening();
      } catch {
        if (!completed) await abort(pending.sessionId);
      }
    };
    const poll = async () => {
      try {
        const body = await inboundGet('/api/local-concierge/inbound/pending');
        const pending = body.pending;
        if (
          pending
          && typeof pending === 'object'
          && typeof (pending as { sessionId?: unknown }).sessionId === 'string'
          && typeof (pending as { mediaBootstrap?: unknown }).mediaBootstrap === 'string'
        ) await start(pending as { sessionId: string; mediaBootstrap: string });
      } catch (error) {
        // The feature may be disabled or the local host may be reloading; the
        // existing active media failure path remains authoritative.
        if (isTerminalDiscoveryError(error)) {
          stopped = true;
          owner.started = false;
        }
      } finally {
        if (!stopped) timer = window.setTimeout(() => void poll(), activeSessionId ? 250 : 2_000);
      }
    };
    void poll();
    // Like the outbound owner, React development remounts must not orphan or
    // duplicate a one-use media handoff. A true renderer unload is a separate
    // process boundary; no browser cleanup can safely infer a caller hangup.
    return () => window.removeEventListener(INBOUND_CALL_ENDED_EVENT, releaseAfterCallerEnd);
  }, []);
}

const CALL_ASSISTANT_FEATURE = featuredSection('#2DD4BF');

export function InboundCallAssistantControl() {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('localConcierge');
  const [state, setState] = useState<InboundState | null>(null);
  const [mutating, setMutating] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [history, setHistory] = useState<readonly InboundCallNoteHistoryItem[]>([]);
  const [historyDetail, setHistoryDetail] = useState<InboundCallNoteHistoryDetail | null>(null);
  const [historyDetailLoading, setHistoryDetailLoading] = useState<string | null>(null);
  const [historyDetailError, setHistoryDetailError] = useState(false);
  const historyDetailRequest = useRef(0);
  const windowsRenderer = typeof window !== 'undefined' && /Windows/i.test(window.navigator.userAgent);
  const refresh = async (): Promise<boolean> => {
    try {
      let next = windowsRenderer
        ? windowsInboundState(await inboundGet('/api/local-concierge/inbound/windows/state'))
        : inboundState(await inboundGet('/api/local-concierge/inbound/state'));
      // The persisted Arm choice survives an Electron restart, while its
      // process-local watcher deliberately does not. Re-arm from this exact
      // authenticated renderer origin to create a fresh watcher instead of
      // presenting an inert "armed" control.
      if (next?.platform === 'macos' && next.armed && !next.session) {
        next = inboundState(await emptyMutation('/api/local-concierge/inbound/arm'));
      }
      setState(next);
      return true;
    } catch (error) {
      setState(null);
      return !isTerminalDiscoveryError(error);
    }
  };
  useEffect(() => {
    let active = true;
    let timer: number | null = null;
    const poll = async () => {
      const shouldContinue = await refresh();
      if (active && shouldContinue) timer = window.setTimeout(() => void poll(), 2_000);
    };
    void poll();
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);
  // A connected macOS call opens the card, so "Call ended" is never hidden.
  const callConnected = state?.platform === 'macos' && state.session?.status === 'connected';
  useEffect(() => {
    if (callConnected) setExpanded(true);
  }, [callConnected]);
  if (!state?.installed || !state.enabled) return null;
  const toggle = async () => {
    if (!state.armed && !window.confirm(state.platform === 'windows' ? WINDOWS_INBOUND_ENABLE_DISCLOSURE : t('macEnableDisclosure'))) return;
    setMutating(true);
    try {
      const path = state.platform === 'windows'
        ? `/api/local-concierge/inbound/windows/${state.armed ? 'disable' : 'enable'}`
        : `/api/local-concierge/inbound/${state.armed ? 'disarm' : 'arm'}`;
      const body = await emptyMutation(path);
      setState(state.platform === 'windows' ? windowsInboundState(body) : inboundState(body));
    } finally {
      setMutating(false);
    }
  };
  const confirmCallerEnded = async () => {
    const sessionId = state.session?.id;
    if (!sessionId || !window.confirm(ui('confirmCallerEnded'))) {
      return;
    }
    setMutating(true);
    try {
      const body = await mutation('/api/local-concierge/inbound/confirm-ended', { sessionId });
      setState(inboundState(body));
      window.dispatchEvent(new CustomEvent(INBOUND_CALL_ENDED_EVENT, { detail: { sessionId } }));
    } finally {
      setMutating(false);
    }
  };
  const toggleHistory = async () => {
    const nextOpen = !historyOpen;
    setHistoryOpen(nextOpen);
    if (!nextOpen) {
      historyDetailRequest.current += 1;
      setHistoryDetail(null);
      setHistoryDetailLoading(null);
      setHistoryDetailError(false);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const path = state.platform === 'windows'
        ? '/api/local-concierge/inbound/windows/history'
        : '/api/local-concierge/inbound/history';
      setHistory(inboundCallHistory(await inboundGet(path)));
    } catch {
      setHistory([]);
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
  };
  const openHistoryDetail = async (note: InboundCallNoteHistoryItem) => {
    const requestId = historyDetailRequest.current + 1;
    historyDetailRequest.current = requestId;
    setHistoryDetail(null);
    setHistoryDetailError(false);
    setHistoryDetailLoading(note.fileName);
    try {
      const historyPath = state.platform === 'windows'
        ? '/api/local-concierge/inbound/windows/history'
        : '/api/local-concierge/inbound/history';
      const detail = inboundCallHistoryDetail(await inboundGet(
        `${historyPath}/${encodeURIComponent(note.fileName)}`,
      ));
      if (!detail || detail.fileName !== note.fileName) throw new Error('Inbound call history detail is unavailable.');
      if (historyDetailRequest.current === requestId) setHistoryDetail(detail);
    } catch {
      if (historyDetailRequest.current === requestId) setHistoryDetailError(true);
    } finally {
      if (historyDetailRequest.current === requestId) setHistoryDetailLoading(null);
    }
  };
  const closeHistoryDetail = () => {
    historyDetailRequest.current += 1;
    setHistoryDetail(null);
    setHistoryDetailLoading(null);
  };
  const canRevealHistory = typeof window.claudeSessions?.showItemInFolder === 'function';
  return (
    <>
      <section
        className={`control-section collapsible inbound-call-assistant-control ${CALL_ASSISTANT_FEATURE.className}${expanded ? ' expanded' : ''}${state.armed ? ' is-armed' : ''}`}
        style={CALL_ASSISTANT_FEATURE.style}
        aria-live="polite"
      >
      <button
        type="button"
        className="control-section-top control-section-toggle"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        <SectionFeatureIcon src="/appstore-icons/call-assistant.png" />
        <div className="control-copy">
          <div className="control-title">{t('inboundCallAssistant')}</div>
          <div className="control-state" data-active={state.armed ? 'true' : undefined}>
            <span className="control-state-text">{state.statusLabel}</span>
          </div>
        </div>
        <ChevronDown className="control-section-arrow" size={14} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {expanded && (
      <>
      <div className="control-row">
        <span className="control-label">{t('answerIncomingCalls')}</span>
        <label className="switch" title={state.armed ? t('disarmAssistantAria') : t('armAssistantAria')}>
          <input
            type="checkbox"
            checked={state.armed}
            disabled={mutating}
            onChange={() => void toggle()}
            aria-label={state.armed ? t('disarmAssistantAria') : t('armAssistantAria')}
          />
          <span className="switch-slider" />
        </label>
      </div>
      {state.platform === 'macos' && state.session?.status === 'connected' && (
        <div className="control-row">
          <span className="control-label">{t('callerAlreadyEnded')}</span>
          <button
            type="button"
            className="inbound-call-assistant-release"
            onClick={() => void confirmCallerEnded()}
            disabled={mutating}
            title={t('useOnlyAfterEndedTitle')}
          >
            {t('callEndedBtn')}
          </button>
        </div>
      )}
      <div className="control-row stacked">
        <div className="inbound-call-assistant-actions">
          <button
            type="button"
            className="inbound-call-history-toggle"
            onClick={() => void toggleHistory()}
            aria-expanded={historyOpen}
          >
            <FolderOpen size={14} aria-hidden="true" />
            {historyOpen ? t('hideCallHistory') : t('callHistory')}
          </button>
          <button
            type="button"
            className={setupStyles.gear}
            aria-label={t('openCallAssistant')}
            title={t('openCallAssistant')}
            onClick={() => void (window as { claudeSessions?: { callAssistant?: { open?(): Promise<void> } } }).claudeSessions?.callAssistant?.open?.()}
          >
            <PhoneCall size={16} aria-hidden="true" />
          </button>
        </div>
        {historyOpen && (
          <div className="inbound-call-history-list">
            <OutboundCallHistory />
            {historyLoading ? <span className="inbound-call-history-empty">{t('loadingSavedCalls')}</span> : historyError ? (
              <span className="inbound-call-history-empty">{t('couldNotLoadSavedCalls')}</span>
            ) : history.length === 0 ? (
              <span className="inbound-call-history-empty">{t('noSavedCallsYet')}</span>
            ) : history.map((note) => (
              <div className="inbound-call-history-item" key={note.path}>
                <FileText size={13} aria-hidden="true" />
                <div className="inbound-call-history-copy">
                  <span title={note.fileName}>{note.fileName}</span>
                  <small>{new Date(note.updatedAt).toLocaleString()}</small>
                </div>
                <div className="inbound-call-history-actions">
                  <button
                    type="button"
                    onClick={() => void openHistoryDetail(note)}
                    disabled={historyDetailLoading === note.fileName}
                    title={t('readSavedCallTitle')}
                  >
                    {historyDetailLoading === note.fileName ? t('btnLoading') : t('btnRead')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.claudeSessions?.showItemInFolder?.(note.path)}
                    disabled={!canRevealHistory}
                    title={canRevealHistory
                      ? state.platform === 'windows' ? t('showInFileExplorer') : t('showInFinder')
                      : t('availableInDesktopApp')}
                  >
                    {t('btnShow')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {historyDetailError && <span className="inbound-call-history-empty">{t('couldNotOpenSavedCall')}</span>}
      </div>
      </>
      )}
      </section>
      {historyDetail && (
        <div className="inbound-call-history-detail-backdrop" role="presentation">
          <section
            className="inbound-call-history-detail"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inbound-call-history-detail-title"
          >
            <header className="inbound-call-history-detail-header">
              <div>
                <h2 id="inbound-call-history-detail-title">{t('savedInboundCall')}</h2>
                <p>{historyDetail.fileName}</p>
                <small>{t('updatedDate', { date: new Date(historyDetail.updatedAt).toLocaleString() })}</small>
              </div>
              <button type="button" onClick={closeHistoryDetail} aria-label={t('closeSavedCallAria')}>
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            <div className="inbound-call-history-detail-content" tabIndex={0} aria-label={t('savedInboundCallAria')}>
              <InboundCallHistoryMarkdown content={historyDetail.content} />
            </div>
            <footer className="inbound-call-history-detail-actions">
              <button type="button" onClick={closeHistoryDetail}>{t('btnClose')}</button>
              <button
                type="button"
                onClick={() => {
                  const source = history.find((note) => note.fileName === historyDetail.fileName);
                  if (source) void window.claudeSessions?.showItemInFolder?.(source.path);
                }}
                disabled={!canRevealHistory}
              >
                {state.platform === 'windows' ? t('showInFileExplorer') : t('showInFinder')}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}

function openMicrophoneSettings(): void {
  void window.claudeSessions?.openExternal?.('ms-settings:privacy-microphone');
}

function LocalConciergePermissionPopup({ onDismiss }: { onDismiss: () => void }) {
  const t = useTranslations('localConcierge');
  const canOpenSettings = /Windows/i.test(window.navigator.userAgent)
    && typeof window.claudeSessions?.openExternal === 'function';
  const titleId = 'local-concierge-permission-title';
  return (
    <div className="local-concierge-permission-backdrop" role="presentation">
      <section
        className="local-concierge-permission-popup"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <button
          type="button"
          className="local-concierge-permission-close"
          onClick={onDismiss}
          aria-label={t('dismissNoticeAria')}
        >
          <X size={16} aria-hidden="true" />
        </button>
        <div className="local-concierge-permission-icon" aria-hidden="true">
          <AlertTriangle size={20} />
        </div>
        <div className="local-concierge-permission-copy">
          <h2 id={titleId}>{t('permissionNeededTitle')}</h2>
          <p>{t('permissionNeededDesc1')}</p>
          <p>{t('permissionNeededDesc2')}</p>
        </div>
        <div className="local-concierge-permission-actions">
          {canOpenSettings && (
            <button type="button" className="local-concierge-permission-primary" onClick={openMicrophoneSettings}>
              {t('openMicSettings')}
              <ExternalLink size={14} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="local-concierge-permission-secondary" onClick={onDismiss}>
            {t('btnDismiss')}
          </button>
        </div>
      </section>
    </div>
  );
}

/**
 * Always-mounted, non-visual owner for automatic pre-answer call media. It is
 * intentionally independent from the selected chat and is the renderer-side
 * bridge for the prompt-to-agent call path, not a Concierge UI surface.
 */
export default function LocalConciergeRealtimeSupervisor() {
  useInboundCallMedia();
  const presentation = useSyncExternalStore(
    supervisor.subscribe,
    supervisor.latestPresentation,
    () => null,
  );
  const [dismissedPresentation, setDismissedPresentation] = useState<typeof presentation>(null);
  useEffect(() => {
    supervisor.start();
    // Do not stop polling from effect cleanup: React development remounts must
    // not duplicate or orphan a live Phone/WebRTC operation. A full renderer
    // unload is a separate recovery boundary; this effect does not claim a
    // host-side deadline while no renderer is alive.
  }, []);
  const showPermissionPopup = !!presentation?.notice
    && presentation.notice.kind === 'permission_required'
    && presentation.notice.phonePlatform === 'windows'
    && presentation !== dismissedPresentation;
  return showPermissionPopup
    ? <LocalConciergePermissionPopup onDismiss={() => setDismissedPresentation(presentation)} />
    : null;
}
