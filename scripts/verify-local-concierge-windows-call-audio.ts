import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  requireLocalConciergeBusinessRealtimeRendererRequest,
  localConciergeRendererReadiness,
} from '../lib/local-concierge/renderer-route';
import { localConciergeFeatureFlags } from '../lib/local-concierge/feature-flags';

const windowsEnv: NodeJS.ProcessEnv = {
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_UI: '1',
  CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: '1',
  CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO: '1',
  CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER: '1',
  NODE_ENV: 'development',
};
const windowsFlags = localConciergeFeatureFlags(windowsEnv, 'win32');
assert.equal(windowsFlags.windowsCallAudio, true);
assert.equal(windowsFlags.developmentCallAudio, true);
assert.equal(windowsFlags.windowsPhoneAutomation, true);

const darwinFlags = localConciergeFeatureFlags({
  ...windowsEnv,
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
}, 'darwin');
assert.equal(darwinFlags.windowsCallAudio, false);
assert.equal(darwinFlags.windowsPhoneAutomation, false);
assert.equal(darwinFlags.developmentCallAudio, true, 'the existing macOS gate remains independent');
assert.equal(localConciergeFeatureFlags(windowsEnv, 'darwin').developmentCallAudio, false);

const mcpRouteSource = fs.readFileSync(
  path.join(process.cwd(), 'app/api/local-concierge/mcp/route.ts'),
  'utf8',
);
assert.match(mcpRouteSource, /useWindowsPhoneLink\s*=\s*process\.platform\s*===\s*'win32'/);
assert.match(mcpRouteSource, /input\.coordinator\.handoffToWindowsPhoneLink\(owner, input\.campaignId\)/);
assert.match(mcpRouteSource, /input\.coordinator\.startAutomatedDirectCall\(owner, input\.campaignId\)/);

const windowsAudioSource = fs.readFileSync(
  path.join(process.cwd(), 'electron/local-concierge-windows-call-audio.js'),
  'utf8',
);
assert.match(windowsAudioSource, /voicemeeter-banana-development-v1/);
assert.match(windowsAudioSource, /Voicemeeter Input \(VB-Audio Voicemeeter VAIO\)/);
assert.match(windowsAudioSource, /Voicemeeter Out B1 \(VB-Audio Voicemeeter VAIO\)/);
assert.match(windowsAudioSource, /Voicemeeter AUX Input \(VB-Audio Voicemeeter VAIO\)/);
assert.match(windowsAudioSource, /Voicemeeter Out B2 \(VB-Audio Voicemeeter VAIO\)/);
assert.match(windowsAudioSource, /eConsole/);
assert.match(windowsAudioSource, /eMultimedia/);
assert.match(windowsAudioSource, /eCommunications/);
assert.match(windowsAudioSource, /RestoreDefaults/);

const electronMainSource = fs.readFileSync(
  path.join(process.cwd(), 'electron/main.js'),
  'utf8',
);
assert.match(electronMainSource, /createWindowsCallAudioRoute\(\{[\s\S]*?profile:\s*selectedWindowsCallAudioProfile\(\)/);

const windowsLauncherSource = fs.readFileSync(
  path.join(process.cwd(), 'scripts/run-local-concierge-windows-phone-link-dev.ps1'),
  'utf8',
);
assert.match(windowsLauncherSource, /CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER\s*=\s*'1'/);

if (process.platform === 'win32') {
  const names = [
    'CORTEX_LOCAL_CONCIERGE_ENABLED',
    'CORTEX_LOCAL_CONCIERGE_UI',
    'CORTEX_LOCAL_CONCIERGE_DIRECT_CALL',
    'CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL',
    'CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF',
    'CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME',
    'CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO',
    'CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER',
    'NODE_ENV',
    'ELECTRON_LOCAL_CONCIERGE_HOST_URL',
    'ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN',
    'ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY',
  ] as const;
  const mutableEnv = process.env as Record<string, string | undefined>;
  const previous = new Map(names.map((name) => [name, mutableEnv[name]]));
  try {
    Object.assign(mutableEnv, windowsEnv, {
      ELECTRON_LOCAL_CONCIERGE_HOST_URL: 'http://127.0.0.1:43123/',
      ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN: 't'.repeat(32),
      ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY: Buffer.alloc(32, 1).toString('base64url'),
    });
    const request = new Request('http://127.0.0.1:43123/api/local-concierge/campaigns/demo/start-ai-after-call-connected', {
      method: 'POST',
      headers: {
        'x-cortex-local-concierge-ui': '1',
        origin: 'http://127.0.0.1:43123',
        host: '127.0.0.1:43123',
        'sec-fetch-site': 'same-origin',
      },
    });
    const url = requireLocalConciergeBusinessRealtimeRendererRequest(request, { mutation: true });
    assert.equal(url.origin, 'http://127.0.0.1:43123');
    assert.equal(localConciergeRendererReadiness({ businessRealtimeAvailable: true }).windowsCallAudioEnabled, true);
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete mutableEnv[name];
      else mutableEnv[name] = value;
    }
  }
}

console.log('PASS: Windows call audio is separately gated, Windows Realtime uses the Windows handoff guard, and Darwin remains on its existing flags.');
