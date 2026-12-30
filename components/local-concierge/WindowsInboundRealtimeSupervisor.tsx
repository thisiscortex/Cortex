'use client';

import { useEffect } from 'react';
import { createCallVoiceClient } from '@/lib/voice/call-voice-client';
import {
  LocalConciergeBusinessRealtimeSupervisor,
  isBusinessCallUserTurnDone,
  type LocalConciergeBusinessRealtimeSupervisorPort,
} from '@/lib/local-concierge/business-realtime-supervisor';
import type { LocalConciergeAutomaticRealtimePending } from '@/lib/local-concierge/types';

const UI_HEADER = 'x-cortex-local-concierge-ui';

async function json(response: Response): Promise<Record<string, unknown>> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error('windows_inbound_renderer_failed'), { code: (body as { code?: unknown }).code });
  return body as Record<string, unknown>;
}

function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return fetch(path, {
    method: 'POST',
    headers: { [UI_HEADER]: '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  }).then(json);
}

function assistantTurnDone(raw: string): boolean {
  try {
    const event = JSON.parse(raw) as {
      type?: unknown;
      turn?: { role?: unknown };
      response?: { status?: unknown; output?: unknown };
    };
    if (event.type === 'turn.done') return event.turn?.role === 'assistant';
    if (event.type !== 'response.done' || event.response?.status !== 'completed'
      || !Array.isArray(event.response.output)) return false;
    return event.response.output.some((item) => (
      !!item
      && typeof item === 'object'
      && (item as { type?: unknown }).type === 'message'
      && (item as { role?: unknown }).role === 'assistant'
    ));
  } catch { return false; }
}

const port: LocalConciergeBusinessRealtimeSupervisorPort = {
  async listPending() {
    const body = await fetch('/api/local-concierge/inbound/windows/pending', {
      headers: { [UI_HEADER]: '1' }, cache: 'no-store',
    }).then(json);
    return Array.isArray(body.pending) ? body.pending as LocalConciergeAutomaticRealtimePending[] : [];
  },
  async reportMediaState(pending, state) {
    await post('/api/local-concierge/inbound/windows/media-state', { sessionId: pending.campaignId, state });
  },
  async start(pending, handlers, signal) {
    const result = await post('/api/local-concierge/inbound/windows/start-media', {});
    if ((result.callAudio as { state?: unknown })?.state !== 'active_muted' || typeof result.mediaBootstrap !== 'string') {
      throw new Error('business_call_media_unavailable');
    }
    let openingPending = false;
    let openingCompleted = false;
    const completeOpening = () => {
      if (!openingPending || openingCompleted) return;
      openingCompleted = true;
      openingPending = false;
      handlers.openingCompleted();
    };
    const realtime = await createCallVoiceClient({
      sessionId: pending.owner.sessionId,
      provider: pending.owner.provider,
      cwd: '', slug: '', voice: '', permissionMode: 'plan', voiceFilter: 'off',
      computerControl: false, obsidian: false, capforge: false, cortexBuilder: false,
      inputMuted: true, outputMuted: true, signal,
    }, {
      onConnected: handlers.connected,
      onConnectionFailed: handlers.connectionFailed,
      onOutputAudioEnergyObserved: handlers.outputAudioEnergyObserved,
      onEvent: (event) => {
        if (event.type === 'business_call_completed' && event.campaignId === pending.campaignId) handlers.completed();
        else if (event.type === 'transcript_done' && event.role === 'assistant') completeOpening();
        else if (event.type === 'transcript_done' && event.role === 'user' && !openingPending) void handlers.firstCalleeSpeech();
      },
      onRealtimeEvent: (raw) => {
        if (assistantTurnDone(raw)) completeOpening();
        else if (!openingPending && isBusinessCallUserTurnDone(raw)) void handlers.firstCalleeSpeech();
      },
    }, result.mediaBootstrap, pending.campaignId);
    return {
      setInputMuted: (muted) => realtime.setInputMuted(muted),
      setOutputMuted: (muted) => realtime.setOutputMuted(muted),
      requestBusinessCallOpening: async () => {
        openingPending = true;
        openingCompleted = false;
        try { await realtime.requestBusinessCallOpening(); } catch (error) { openingPending = false; throw error; }
      },
      destroy: () => realtime.destroy(),
    };
  },
  async calleeSpeechObserved() {},
  async failAndHangup(pending) {
    await post('/api/local-concierge/inbound/windows/end', { sessionId: pending.campaignId });
    return { status: 'completed' };
  },
  async stopForTakeover(pending) {
    await post('/api/local-concierge/inbound/windows/end', { sessionId: pending.campaignId });
  },
};

const ROOT_KEY = '__cortexWindowsInboundRealtimeSupervisor';
const root = globalThis as typeof globalThis & { [ROOT_KEY]?: LocalConciergeBusinessRealtimeSupervisor };
const supervisor = root[ROOT_KEY] || (root[ROOT_KEY] = new LocalConciergeBusinessRealtimeSupervisor(port, { idlePollMs: 250 }));

export default function WindowsInboundRealtimeSupervisor() {
  useEffect(() => { supervisor.start(); }, []);
  return null;
}
