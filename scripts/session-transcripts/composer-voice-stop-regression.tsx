import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChatInput } from '@/components/chat/composer/ChatComposer';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import type { ComposerRealtimeCall } from './composer-realtime-fixture';

const wait = (ms = 70) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

/** Exercise explicit stop, host end-call, executor completion and stale events. */
export async function verifyComposerVoiceStop() {
  const previousFetch = window.fetch;
  const previousNative = window.claudeSessions;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  window.composerRealtimeCalls = [];
  window.fetch = async () => Response.json({ engine: 'codex', mode: 'codex-realtime', stt: 'provider-native', tts: 'provider-native', ttsState: 'ready', duplex: true, workingDirectory: '/fixture' });
  Object.defineProperty(window, 'claudeSessions', { configurable: true, writable: true, value: {
    ensureMicrophone: async () => 'granted',
    voice: { getConnection: async () => null, getTtsInstallStatus: async () => ({ state: 'idle' }) },
  } });
  const mic = () => host.querySelector('.composer-voice-btn');
  const stop = () => host.querySelector<HTMLButtonElement>('.composer-live-voice-stop');
  const start = async (): Promise<ComposerRealtimeCall> => {
    const previous = window.composerRealtimeCalls.length;
    host.querySelector<HTMLButtonElement>('.composer-live-voice-btn')!.click();
    await wait(140);
    check(window.composerRealtimeCalls.length === previous + 1, 'fixture did not connect a fresh realtime call');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait();
    check(!mic() && stop(), 'an active call must hide dictation and expose Stop');
    return window.composerRealtimeCalls.at(-1)!;
  };
  try {
    root.render(<NativeViewOcclusionProvider><ChatInput onSend={async () => {}}
      liveVoiceEnabled voiceProvider="codex" voiceMode="codex-realtime" voiceCwd="/fixture" voiceSlug="fixture" voiceSessionId="fixture"
      conversationKey="codex:local:fixture:fixture" /></NativeViewOcclusionProvider>);
    await wait();
    check(mic(), 'idle composer must expose dictation');
    const first = await start();
    first.handlers.onEvent({ type: 'executor_completed' }); await wait();
    check(!mic() && stop(), 'executor completion must not end the voice call');
    first.handlers.onEvent({ type: 'closed', reason: 'stopped' }); await wait();
    check(first.destroyed && mic() && !stop(), 'host/spoken end-call left dictation hidden or a ghost Stop');
    const second = await start();
    first.handlers.onEvent({ type: 'closed', reason: 'late-duplicate' }); await wait();
    check(!mic() && stop(), 'an old closed event must not unhide dictation in a new call');
    second.handlers.onConnectionFailed(); await wait();
    check(!mic() && stop(), 'a connection error must retain the user Stop choice');
    stop()!.click(); await wait();
    check(mic() && !stop(), 'manual Stop after error must restore dictation');
    const third = await start();
    stop()!.click(); await wait();
    check(third.destroyed && mic() && !stop(), 'manual Stop on a connected call must restore dictation');
  } finally {
    root.unmount(); host.remove(); window.fetch = previousFetch; window.claudeSessions = previousNative;
  }
}
