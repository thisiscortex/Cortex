import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { NativeViewOcclusionProvider } from '../components/NativeViewOcclusion';
import { ChatInput } from '../components/chat/composer/ChatComposer';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

const selectedLocale = new URLSearchParams(window.location.search).get('locale');
const locale = selectedLocale === 'vi' || selectedLocale === 'fr' ? selectedLocale : 'en';
const messages = locale === 'vi' ? vi : locale === 'fr' ? fr : en;
document.documentElement.lang = locale;

/** Browser-only integration fixture: trusted native responses are simulated. */
const listeners = new Set<(value: unknown) => void>();
const ttsListeners = new Set<(value: unknown) => void>();
const alreadyInstalling = new URLSearchParams(window.location.search).get('scenario') === 'installing';
const legacyTtsOnly = new URLSearchParams(window.location.search).get('scenario') === 'tts-unavailable';
let ttsInstalled = false;
Object.assign(window, {
  claudeSessions: {
    ensureMicrophone: async () => 'granted',
    voice: {
      getConnection: async () => ({
        url: 'ws://127.0.0.1:1/voice',
        token: 'fixture',
        status: alreadyInstalling ? {
          state: 'installing',
          engine: 'mlx',
          progress: { stage: 'runtime_download', receivedBytes: 75 * 1024 ** 2, totalBytes: 300 * 1024 ** 2 },
        } : {
          state: 'unavailable',
          engine: 'mlx',
          model: 'mlx-community/whisper-small-mlx',
          code: 'model_missing',
          error: 'The local speech model is missing in this fixture.',
          installCommand: 'Open the local speech setup instructions',
        },
      }),
      getStatus: async () => ({ state: 'unavailable', code: 'model_missing' }),
      onInstallProgress: (callback: (value: unknown) => void) => {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
      getTtsInstallStatus: async () => ({ state: 'idle' }),
      onTtsInstallProgress: (callback: (value: unknown) => void) => {
        ttsListeners.add(callback);
        return () => ttsListeners.delete(callback);
      },
      installTts: async () => {
        if (legacyTtsOnly) return { state: 'unavailable' };
        for (const event of [
          { stage: 'runtime_download', component: 'tts', receivedBytes: 50 * 1024 ** 2, totalBytes: 200 * 1024 ** 2 },
          { stage: 'runtime_extract', component: 'tts' },
          { stage: 'model_download', component: 'tts', receivedBytes: 70 * 1024 ** 2, totalBytes: 175 * 1024 ** 2 },
          { stage: 'model_verify', component: 'tts' },
          { stage: 'profile_verify', component: 'tts' },
          { stage: 'ready', component: 'tts' },
          { stage: 'runtime_ready', component: 'tts' },
        ]) {
          ttsListeners.forEach((listener) => listener(event));
          await new Promise((resolve) => setTimeout(resolve, event.stage.includes('download') ? 5_000 : 700));
        }
        ttsInstalled = true;
        return { state: 'ready' };
      },
      install: async () => {
        if (alreadyInstalling) listeners.forEach((listener) => listener({
          stage: 'runtime_download', receivedBytes: 75 * 1024 ** 2, totalBytes: 300 * 1024 ** 2,
        }));
        for (const progress of [
          { stage: 'preparing_runtime' },
          { stage: 'runtime_download', receivedBytes: 75 * 1024 ** 2, totalBytes: 300 * 1024 ** 2 },
          { stage: 'runtime_download', receivedBytes: 210 * 1024 ** 2, totalBytes: 300 * 1024 ** 2 },
          { stage: 'runtime_extract' },
          { stage: 'model', model: 'fixture-small' },
          { stage: 'verifying' },
          { stage: 'complete' },
        ]) {
          listeners.forEach((listener) => listener(progress));
          await new Promise((resolve) => setTimeout(resolve, progress.stage === 'runtime_download' ? 6_000 : 800));
        }
        return { state: 'ready', engine: 'mlx', model: 'fixture-small', warm: true };
      },
    },
  },
});

let localRepairStarted = 0;
let localTtsReleaseCount = 0;
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url.startsWith('/api/voice/tts/lease')) {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { action?: string } : {};
    if (body.action === 'release') {
      localTtsReleaseCount += 1;
      const output = document.getElementById('lease-events');
      if (output) output.textContent = `Local TTS leases released: ${localTtsReleaseCount}`;
    }
    return new Response('{"ok":true}', { status: 200 });
  }
  if (url.startsWith('/api/codex/transcribe')) {
    // One-shot dictation: a fixed transcript after a short, visible delay.
    await new Promise((resolve) => setTimeout(resolve, 900));
    return new Response(JSON.stringify({ text: 'fixture dictated words' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.startsWith('/api/voice/capability')) {
    return new Response(JSON.stringify({
      engine: 'local', mode: 'stt-tts', stt: 'local-whisper', tts: ttsInstalled ? 'pcm' : 'none',
      ttsState: ttsInstalled ? 'ready' : 'unavailable', duplex: false,
      reason: 'The local Jarvis voice is not installed in this fixture.',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.startsWith('/api/update')) {
    if (init?.method === 'POST') {
      localRepairStarted = Date.now();
      return new Response(JSON.stringify({ state: 'running', progress: 2, phase: 'Preparing local Jarvis voice…' }), { status: 200 });
    }
    const elapsed = Date.now() - localRepairStarted;
    const status = elapsed > 3_000
      ? { state: 'success', progress: 100, phase: 'Local Jarvis voice ready' }
      : elapsed > 1_500
        ? { state: 'running', progress: 70, phase: 'Downloading the voice model…' }
        : { state: 'running', progress: 12, phase: 'Preparing local Jarvis voice…' };
    return new Response(JSON.stringify({ status }), { status: 200 });
  }
  return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={locale} messages={messages}>
    <NativeViewOcclusionProvider>
      <main>
        <h1>Voice selection integration fixture</h1>
        <p>Press the composer voice button. Native capability, progress and dictation transcription are simulated; no model or network request runs.</p>
        <output id="lease-events" role="status">Local TTS leases released: 0</output>
        <output id="sent-messages" role="status">Sent: none</output>
        <ChatInput
          onSend={async (text) => {
            const output = document.getElementById('sent-messages');
            if (output) output.textContent = `Sent: ${text}`;
          }}
          provider="local"
          liveVoiceEnabled
          voiceMode="stt-tts"
          voiceProvider="local"
          voiceCwd="/fixture"
        />
      </main>
    </NativeViewOcclusionProvider>
  </NextIntlClientProvider>,
);
