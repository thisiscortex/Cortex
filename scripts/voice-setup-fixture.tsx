import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { NativeViewOcclusionProvider } from '../components/NativeViewOcclusion';
import { VoiceSetupDialog } from '../components/voice-setup/VoiceSetupDialog';
import type { VoiceInstallProgress } from '../lib/voice/types';
import type { LocalVoiceRepairProgress } from '../components/chat/types';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

const selectedLocale = new URLSearchParams(window.location.search).get('locale');
const locale = selectedLocale === 'vi' || selectedLocale === 'fr' ? selectedLocale : 'en';
const messages = locale === 'vi' ? vi : locale === 'fr' ? fr : en;
document.documentElement.lang = locale;

/** Isolated UI fixture: no provider, microphone, installation, or account access. */
function VoiceSetupFixture() {
  const [open, setOpen] = useState(true);
  const [sttNeeded, setSttNeeded] = useState(true);
  const [ttsNeeded, setTtsNeeded] = useState(true);
  const [sttInstalling, setSttInstalling] = useState(false);
  const [ttsInstalling, setTtsInstalling] = useState(false);
  const [sttProgress, setSttProgress] = useState<VoiceInstallProgress | null>(null);
  const [ttsProgress, setTtsProgress] = useState<LocalVoiceRepairProgress | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const installStt = () => {
    setSttInstalling(true);
    setSttProgress({ stage: 'preparing_runtime' });
    window.setTimeout(() => setSttProgress({ stage: 'runtime_download', receivedBytes: 75 * 1024 ** 2, totalBytes: 300 * 1024 ** 2 }), 700);
    window.setTimeout(() => setSttProgress({ stage: 'runtime_download', receivedBytes: 210 * 1024 ** 2, totalBytes: 300 * 1024 ** 2 }), 1_500);
    window.setTimeout(() => setSttProgress({ stage: 'runtime_extract' }), 2_300);
    window.setTimeout(() => setSttProgress({ stage: 'model', model: 'fixture-small' }), 3_100);
    window.setTimeout(() => setSttProgress({ stage: 'verifying' }), 3_900);
    window.setTimeout(() => { setSttInstalling(false); setSttNeeded(false); }, 4_700);
  };
  const installTts = () => {
    setTtsError(null);
    setTtsInstalling(true);
    setTtsProgress({ state: 'running', progress: 16, phase: 'Preparing local voice…' });
    window.setTimeout(() => setTtsProgress({ state: 'running', progress: 61, phase: 'Downloading model…' }), 900);
    window.setTimeout(() => { setTtsInstalling(false); setTtsNeeded(false); }, 2_000);
  };

  return <NextIntlClientProvider locale={locale} messages={messages}>
    <NativeViewOcclusionProvider>
      <main>
        <h1>Voice setup UI fixture</h1>
        <p>Fixture uses the production dialog with local state only.</p>
        <p role="status">STT: {sttNeeded ? 'missing' : 'ready'} · TTS: {ttsNeeded ? 'missing' : 'ready'}</p>
        <button type="button" onClick={() => setOpen(true)}>Open setup</button>{' '}
        <button type="button" onClick={() => document.documentElement.classList.toggle('theme-light')}>Toggle light theme</button>{' '}
        <button type="button" onClick={() => setTtsError('Fixture download failed. Retry the installation.')}>Simulate TTS error</button>{' '}
        <button type="button" onClick={() => { setOpen(true); setSttNeeded(true); setTtsNeeded(true); }}>Reset missing runtimes</button>
      </main>
      {open && (sttNeeded || ttsNeeded) && <VoiceSetupDialog
        stt={{
          needed: sttNeeded,
          installing: sttInstalling,
          progress: sttProgress,
          failure: { message: 'Speech model missing in the fixture.', code: 'model_missing', canAutoInstall: true },
          onInstall: installStt,
          onCopySetup: () => {},
        }}
        tts={{
          needed: ttsNeeded,
          installing: ttsInstalling,
          progress: ttsProgress,
          error: ttsError,
          onInstall: installTts,
        }}
        onClose={() => setOpen(false)}
      />}
    </NativeViewOcclusionProvider>
  </NextIntlClientProvider>;
}

createRoot(document.getElementById('root')!).render(<VoiceSetupFixture />);
