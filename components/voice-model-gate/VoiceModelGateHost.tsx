'use client';

import { useCallback, useEffect, useId } from 'react';
import { useAppStore } from '@/lib/stores/app-store';
import VoiceModelGatePrompt from './VoiceModelGatePrompt';
import { VOICE_MODEL_READY_EVENT } from './useVoiceModelGateTrigger';
import { useVoiceModelGate } from './useVoiceModelGate';

const SESSION_DECLINE_KEY = 'cortex:voice-model-prompt-declined';

/** Mount once (SessionsApp). Extra mounts claim nothing and draw nothing, so there is never a second prompt. */
export default function VoiceModelGateHost() {
  const id = useId();
  const open = useAppStore((s) => s.voiceModelPromptOpen);
  const source = useAppStore((s) => s.voiceModelPromptSource);
  const owner = useAppStore((s) => s.voiceModelPromptHost);
  const claim = useAppStore((s) => s.claimVoiceModelPromptHost);
  const release = useAppStore((s) => s.releaseVoiceModelPromptHost);
  const close = useAppStore((s) => s.closeVoiceModelPrompt);

  useEffect(() => {
    claim(id);
    return () => release(id);
  }, [claim, release, id]);

  // "Not now" is remembered for this session (sessionStorage survives reloads of the window, not a new launch).
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(SESSION_DECLINE_KEY) === '1') close({ declined: true });
    } catch { /* storage unavailable: the in-memory flag still applies */ }
  }, [close]);

  const isOwner = owner === id;
  const dismiss = useCallback((declined: boolean) => {
    close({ declined });
    if (declined) { try { window.sessionStorage.setItem(SESSION_DECLINE_KEY, '1'); } catch { /* ignore */ } }
  }, [close]);

  const gate = useVoiceModelGate({ active: open && isOwner, onReady: () => {
    close();
    window.dispatchEvent(new Event(VOICE_MODEL_READY_EVENT));
  } });

  // A fresh sign-in must not wait out the server's 15 s "ineligible" cache.
  const onLoggedIn = useCallback(() => {
    void fetch('/api/voice/capability?recheckRealtime=1', { cache: 'no-store' }).catch(() => undefined);
    close();
  }, [close]);

  // If the voice is already on disk, skip the prompt entirely.
  if (!open || !isOwner) return null;
  // Wait for the first server answer so an already-installed voice never flashes a prompt.
  if (!gate.state && !gate.requestError) return null;
  if (gate.state?.phase === 'ready') return null;
  return (
    <VoiceModelGatePrompt
      source={source}
      state={gate.state}
      busy={gate.busy}
      requestError={gate.requestError}
      onDownload={() => void gate.download()}
      onCancel={() => void gate.cancel()}
      onLoggedIn={onLoggedIn}
      onClose={() => dismiss(gate.state?.phase !== 'downloading')}
    />
  );
}
