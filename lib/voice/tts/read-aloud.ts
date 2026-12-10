'use client';

import {
  CodexReadAloudClient,
  speechChunksForReadAloud,
} from '@/lib/voice/codex-read-aloud-client';
import { relayLocale } from '@/lib/voice/relay-phrases';
import { reportObservedClientError } from '@/lib/observability/observed-fetch';
import type { FeatureReference } from '@/lib/self-debug/feature-client';
import type { FeatureTarget } from '@/lib/self-debug/features';
import { PcmTts } from './pcm-tts';

export type ReadAloudPhase = 'idle' | 'loading' | 'speaking' | 'error';

export interface ReadAloudSnapshot {
  activeId: string | null;
  phase: ReadAloudPhase;
  blocked: boolean;
  error?: ReadAloudErrorInfo | null;
}

export interface ReadAloudErrorInfo {
  message: string;
  operationId: string;
  target: Extract<FeatureTarget, { feature: 'read-aloud' }>;
  reference: FeatureReference | null;
}

interface ActivePlayback {
  cancel(): void;
}

const IDLE_SNAPSHOT: ReadAloudSnapshot = Object.freeze({ activeId: null, phase: 'idle', blocked: false });
let snapshot = IDLE_SNAPSHOT;
let active: ActivePlayback | null = null;
let generation = 0;
const liveVoiceOwners = new Set<string>();
const listeners = new Set<() => void>();

function publish(next: ReadAloudSnapshot): void {
  if (snapshot.activeId === next.activeId && snapshot.phase === next.phase
    && snapshot.blocked === next.blocked && snapshot.error === next.error) return;
  snapshot = Object.freeze(next);
  for (const listener of listeners) listener();
}

function cancelActive(): void {
  generation += 1;
  const current = active;
  active = null;
  current?.cancel();
  publish({ activeId: null, phase: 'idle', blocked: liveVoiceOwners.size > 0, error: null });
}

function publishError(id: string, token: number, error: ReadAloudErrorInfo): void {
  if (generation !== token) return;
  active = null;
  publish({ activeId: id, phase: 'error', blocked: liveVoiceOwners.size > 0, error });
}

async function runPcmFallback(id: string, text: string, token: number, codexError: ReadAloudErrorInfo): Promise<void> {
  let heardAudio = false;
  const tts = new PcmTts(
    relayLocale(text),
    'answer',
    undefined,
    undefined,
    () => {
      if (generation !== token || active !== playback) return;
      heardAudio = true;
      publish({ activeId: id, phase: 'speaking', blocked: false, error: null });
    },
    undefined,
    'off',
  );
  const playback: ActivePlayback = { cancel: () => tts.cancel() };
  if (generation !== token) return;
  active = playback;
  tts.push(text);
  await tts.finish();
  if (generation !== token || active !== playback) return;
  active = null;
  if (heardAudio) publish({ activeId: null, phase: 'idle', blocked: false, error: null });
  else {
    const fallbackError = new Error('Read Aloud fallback produced no audio');
    reportObservedClientError(fallbackError, { operation: 'request', route: '/api/voice/tts', method: 'POST',
      category: 'operational', provider: 'codex' });
    publishError(id, token, codexError);
  }
}

async function runReadAloud(id: string, text: string, token: number): Promise<void> {
  const abortController = new AbortController();
  let client: CodexReadAloudClient | null = null;
  let codexStartedSpeaking = false;
  const placeholder: ActivePlayback = {
    cancel: () => {
      abortController.abort();
      void client?.destroy();
    },
  };
  active = placeholder;
  try {
    const chunks = speechChunksForReadAloud(text);
    if (!chunks.length) throw new Error('This answer has no speakable text');
    client = await CodexReadAloudClient.create(() => {
      if (generation !== token || active !== placeholder) return;
      codexStartedSpeaking = true;
      publish({ activeId: id, phase: 'speaking', blocked: false, error: null });
    }, abortController.signal);
    if (generation !== token || active !== placeholder) {
      await client.destroy();
      return;
    }
    for (const chunk of chunks) {
      await client.speak(chunk);
      if (generation !== token || active !== placeholder) return;
    }
    await client.destroy('complete');
    client = null;
    if (generation !== token || active !== placeholder) return;
    active = null;
    publish({ activeId: null, phase: 'idle', blocked: false, error: null });
  } catch (error) {
    const decorated = error as Error & { operationId?: string; target?: ReadAloudErrorInfo['target'];
      reference?: FeatureReference | null; status?: number };
    await client?.destroy().catch(() => {});
    client = null;
    if (generation !== token || active !== placeholder) return;
    const operationId = decorated.operationId || crypto.randomUUID();
    const errorInfo: ReadAloudErrorInfo = {
      message: decorated.message || 'Read Aloud failed',
      operationId,
      target: decorated.target || { feature: 'read-aloud', operationId },
      reference: decorated.reference ?? null,
    };
    reportObservedClientError(decorated, { operation: 'request', route: '/api/voice/read-aloud', method: 'POST',
      status: decorated.status, category: decorated.status && decorated.status < 500 ? 'operational' : 'defect', provider: 'codex' });
    active = null;
    // Never replay an answer from the beginning after Codex already produced
    // audible output. Fallback is only for startup/access/transport failure.
    if (codexStartedSpeaking) {
      publishError(id, token, errorInfo);
      return;
    }
    await runPcmFallback(id, text, token, errorInfo);
  }
}

async function beginReadAloud(id: string, text: string): Promise<void> {
  cancelActive();
  const token = ++generation;
  publish({ activeId: id, phase: 'loading', blocked: false, error: null });
  await runReadAloud(id, text, token);
}

export const readAloudPlayback = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): ReadAloudSnapshot {
    return snapshot;
  },
  getServerSnapshot(): ReadAloudSnapshot {
    return IDLE_SNAPSHOT;
  },
  toggle(id: string, text: string): void {
    if (!id || !text.trim() || liveVoiceOwners.size > 0) return;
    if (snapshot.activeId === id && (snapshot.phase === 'loading' || snapshot.phase === 'speaking')) {
      cancelActive();
      return;
    }
    void beginReadAloud(id, text);
  },
  async retry(id: string, text: string): Promise<string> {
    if (liveVoiceOwners.size > 0) throw new Error('Stop Live voice before retrying Speak.');
    await beginReadAloud(id, text);
    if (snapshot.phase === 'error') throw new Error(snapshot.error?.message || 'Read Aloud retry failed.');
    return 'Read Aloud session restarted and completed.';
  },
  cancel(): void {
    cancelActive();
  },
  setLiveVoiceActive(owner: string, value: boolean): void {
    if (value) liveVoiceOwners.add(owner);
    else liveVoiceOwners.delete(owner);
    const blocked = liveVoiceOwners.size > 0;
    if (blocked && active) cancelActive();
    publish({
      activeId: blocked ? null : snapshot.activeId,
      phase: blocked ? 'idle' : snapshot.phase,
      blocked,
      error: blocked ? null : snapshot.error,
    });
  },
};
