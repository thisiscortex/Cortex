'use client';

import { useEffect, useRef } from 'react';
import type { CodexRealtimeClient } from '@/lib/voice/codex-realtime-client';
import type { JarvisLiveBridge } from '@/lib/voice/jarvis-live/client';
import { onVoiceResumeRequested, takeVoiceResume } from '@/lib/voice/jarvis-live/voice-resume';

const jarvisLive = () => (window as Window & { claudeSessions?: { jarvisLive?: JarvisLiveBridge } }).claudeSessions?.jarvisLive;

/**
 * One voice listens at a time: this chat's call ends when Jarvis Live starts
 * one, however it was opened, and does not stay up if started during one.
 */
export function useYieldToJarvisLive(active: boolean, endVoice: () => void) {
  const end = useRef(endVoice);
  end.current = endVoice;

  useEffect(() => {
    if (!active) return undefined;
    let current = true;
    void jarvisLive()?.status().then((reply) => { if (current && reply.ok && reply.value.inCall) end.current(); }).catch(() => {});
    const stop = jarvisLive()?.onEvent((event) => { if (event.kind === 'call-starting') end.current(); });
    return () => { current = false; stop?.(); };
  }, [active]);
}

/**
 * Reopens this chat's voice call when Jarvis Live, opened from it, is closed,
 * and asks the voice what happened there.
 */
export function useJarvisVoiceResume({ sessionId, ready, startVoice, client }: {
  sessionId: string | null | undefined;
  /** No call is running and a new one may start. */
  ready: boolean;
  startVoice: () => Promise<void>;
  client: () => CodexRealtimeClient | null;
}) {
  const call = useRef({ startVoice, client });
  call.current = { startVoice, client };

  useEffect(() => {
    if (!sessionId || !ready) return;
    const resume = () => {
      const request = takeVoiceResume(sessionId);
      if (!request) return;
      void call.current.startVoice()
        .then(() => { request.after?.(); return call.current.client()?.askAloud(request.prompt); })
        .catch((error) => console.error('[jarvis-live] Voice could not report the conversation.', error));
    };
    resume();
    return onVoiceResumeRequested(resume);
  }, [sessionId, ready]);
}
