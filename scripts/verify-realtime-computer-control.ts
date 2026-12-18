import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RealtimeSession } from '../lib/voice/codex-realtime-session';

// Run standalone. Set the state root before importing any path consumers.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-computer-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = root;
try {
  const { SESSION_SETTINGS_FILE } = await import('../lib/paths');
  assert.equal(path.dirname(SESSION_SETTINGS_FILE), root);
  const { adoptScopedSessionSettings, setScopedSessionSettings } = await import('../lib/session-settings');
  const { createVoiceConversationIdentity } = await import('../lib/voice/conversation-identity');
  const { refreshRealtimeComputerControl: refresh } = await import('../lib/voice/realtime-computer-control');
  const draft = createVoiceConversationIdentity({
    provider: 'codex', providerHomeKey: 'sch1_voice', sessionId: 'draft-voice-example', cwd: root,
  });
  const canonical = { ...draft, sessionId: 'canonical' };
  const call: Parameters<typeof refresh>[0] = {
    provider: 'codex', continuityIdentity: draft, businessCall: null, computerControl: true,
  };
  assert.equal(refresh(call), false, 'a client flag alone cannot authorize a turn');
  setScopedSessionSettings(draft, { computerControl: true });
  assert.equal(refresh(call), true);
  adoptScopedSessionSettings(draft, canonical, {});
  call.continuityIdentity = canonical;
  assert.equal(refresh(call), true, 'draft adoption moves the permission');
  setScopedSessionSettings(canonical, { computerControl: false });
  assert.equal(refresh(call), false, 'next turn loses the tool without reconnecting');
  setScopedSessionSettings(canonical, { computerControl: true });
  assert.equal(refresh(call), true);
  assert.equal(refresh({ ...call, continuityIdentity: { ...canonical, providerHomeKey: 'sch1_other' } }), false);
  assert.equal(refresh({ ...call, provider: 'claude' }), false);
  assert.equal(refresh({ ...call, businessCall: {} as RealtimeSession['businessCall'] }), false);
  console.log('Realtime Computer Use scope, adoption and live toggling passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
