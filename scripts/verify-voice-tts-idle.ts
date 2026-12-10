import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import os from 'node:os';
import { findPythonBin } from '../lib/paths';

// Lease/idle behaviour is provider-agnostic. This drives the real tts-provider
// and lease route against a protocol-compatible fake Pocket daemon, in an isolated
// voice-tts root, so no model is needed. It also proves the single-instance
// lock is released when the idle timer stops the daemon.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-tts-idle-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  CORTEX_VOICE_TTS_ROOT: path.join(root, 'voice-tts'),
  CORTEX_VOICE_TTS_TEST_IDLE_MS: '150',
  CORTEX_VOICE_TTS_TEST_PYTHON: findPythonBin(),
  CORTEX_VOICE_TTS_TEST_SCRIPT: path.resolve(import.meta.dirname, 'voice-tests/fake_tts_daemon.py'),
  FAKE_TTS_STARTUP_SECONDS: '0.2',
  CORTEX_VOICE_TTS_PROVIDER: 'local',
  CORTEX_OPENAI_API_KEY: '',
  OPENAI_API_KEY: '',
  CORTEX_ELEVENLABS_API_KEY: '',
  ELEVENLABS_API_KEY: '',
});
const lockFile = path.join(process.env.CORTEX_VOICE_TTS_ROOT!, '.daemon.lock');

const provider = await import('../lib/voice/tts-provider');
const { POST } = await import('../app/api/voice/tts/lease/route');
const leaseId = 'b1a6e7c4-310e-4e01-a2c8-41ad35d68937';
const post = async (body: string) => POST(new Request('http://127.0.0.1/api/voice/tts/lease', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
}));
const waitUntil = async (condition: () => boolean, ms: number) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for local Pocket process lifecycle');
};
type TestDaemon = { proc: { pid?: number; kill: () => void } };
const state = (globalThis as typeof globalThis & {
  __cortexVoiceTtsRuntime?: { daemon?: TestDaemon | null };
}).__cortexVoiceTtsRuntime;

assert.equal((await post('{')).status, 400);
assert.equal((await post(JSON.stringify({ action: 'keepalive', leaseId: 'bad' }))).status, 400);
assert.equal((await post('x'.repeat(257))).status, 413);
assert.equal((await POST(new Request('http://127.0.0.1/api/voice/tts/lease', {
  method: 'POST', headers: { Origin: 'https://example.com' },
  body: JSON.stringify({ action: 'keepalive', leaseId }),
}))).status, 403);
assert.equal((await post(JSON.stringify({ action: 'keepalive', leaseId }))).status, 200);

let first: TestDaemon | null = null;
try {
  assert.equal(await provider.localTtsAvailable(), true);
  await provider.warmLocalDaemon();
  assert.equal(provider.localTtsDaemonReady(), true);
  first = state?.daemon ?? null;
  assert.ok(first?.proc.pid);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(provider.localTtsDaemonReady(), true, 'active lease must retain the warm model');
  assert.equal(JSON.parse(fs.readFileSync(lockFile, 'utf8')).childPid, first.proc.pid, 'the daemon lock names the running daemon');

  const result = await provider.synthesizePcm({ text: 'Ready.' });
  assert.equal(result?.provider, 'local');
  const reader = result!.stream.getReader();
  let pcmBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pcmBytes += value.byteLength;
  }
  assert.ok(pcmBytes > 0 && pcmBytes % 2 === 0, 'the retained process must stream real PCM');

  assert.equal((await post(JSON.stringify({ action: 'release', leaseId }))).status, 200);
  assert.equal((await post(JSON.stringify({ action: 'keepalive', leaseId }))).status, 400,
    'a late capability request cannot resurrect a released session');
  await waitUntil(() => !provider.localTtsDaemonReady() && !state?.daemon, 5_000);
  await waitUntil(() => !fs.existsSync(lockFile), 3_000);

  await provider.warmLocalDaemon();
  assert.equal(provider.localTtsDaemonReady(), true, 'the next voice turn must restart Pocket');
  const secondPid = state?.daemon?.proc.pid;
  assert.ok(secondPid && secondPid !== first.proc.pid);
  await waitUntil(() => !provider.localTtsDaemonReady() && !state?.daemon, 5_000);
  console.log(JSON.stringify({ ok: true, pcmBytes, firstPid: first.proc.pid, secondPid }));
} finally {
  state?.daemon?.proc.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
