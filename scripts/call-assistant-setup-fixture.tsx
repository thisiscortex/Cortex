import React from 'react';
import { createRoot } from 'react-dom/client';
import CallAssistantSetupNotice from '../components/appstore/CallAssistantSetupNotice';
import storeStyles from '../components/appstore/appstore.module.css';
import type { WindowsCallAudioRebootState } from '../lib/call-assistant/windows-reboot-contract';

type FixtureState = WindowsCallAudioRebootState | 'mac' | 'error';
let state: FixtureState = 'pending';
let busy = false;
let generation = 0;
let restartCount = 0;
const requests: string[] = [];
const root = createRoot(document.getElementById('root')!);
const render = () => root.render(<div className={storeStyles.root} style={{ width: '100%', padding: 12, boxSizing: 'border-box' }}>
  <CallAssistantSetupNotice key={generation} installed busy={busy} />
</div>);
const originalFetch = window.fetch;
window.fetch = async (input, options) => {
  const url = String(input);
  if (!url.startsWith('/api/appstore/install?productId=call-assistant')) return originalFetch(input, options);
  requests.push(url);
  if (state === 'error') throw new Error('Fixture status read failed');
  const required = state === 'pending' || state === 'unknown';
  return new Response(JSON.stringify({
    windowsReboot: {
      status: state === 'mac' ? 'not_required' : state,
      required,
      message: state === 'verified' ? 'Windows reboot confirmed. Windows has restarted since Call Assistant audio setup.'
        : required ? 'Restart Windows before using Call Assistant. Choose Start > Power > Restart, then open Cortex.' : null,
    },
    restartRequired: state === 'mac' || state === 'pending' || state === 'unknown',
    restartMessage: state === 'mac' ? 'Call Assistant installed. Restart Cortex before using calling.' : null,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
window.claudeSessions = {
  callAssistant: { restart: async () => { restartCount++; return { ok: false, reason: 'dev_launcher' }; } },
} as typeof window.claudeSessions;

declare global {
  interface Window {
    callAssistantSetupFixture: {
      setState(value: FixtureState): void;
      setBusy(value: boolean): void;
      remount(): void;
      requests(): string[];
      restartCount(): number;
    };
  }
}
window.callAssistantSetupFixture = {
  setState(value) { state = value; },
  setBusy(value) { busy = value; render(); },
  remount() { generation++; render(); },
  requests() { return [...requests]; },
  restartCount() { return restartCount; },
};
render();
