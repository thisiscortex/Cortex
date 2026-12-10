import assert from 'node:assert/strict';
import path from 'node:path';

const runtimeRoot = process.argv[2];
if (!runtimeRoot || !path.isAbsolute(runtimeRoot)) throw new Error('Pass an absolute, isolated voice install root');
Object.assign(process.env, { NODE_ENV: 'test' });
process.env.CORTEX_VOICE_TEST_RUNTIME_ROOT = runtimeRoot;
process.env.CORTEX_VOICE_TTS_PYTHON = '';
process.env.CORTEX_VOICE_TTS_PROVIDER = 'local';
process.env.CORTEX_OPENAI_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.CORTEX_ELEVENLABS_API_KEY = '';
process.env.ELEVENLABS_API_KEY = '';
process.env.HF_HUB_OFFLINE = '1';
process.env.TRANSFORMERS_OFFLINE = '1';

const { installedVoiceRuntime } = await import('../electron/voice-runtime-main.js');
const selected = installedVoiceRuntime('tts');
assert.ok(selected, 'the installed TTS artifact did not pass host validation');
const provider = await import('../lib/voice/tts-provider');
assert.equal(await provider.localTtsAvailable(), true, 'artifact Python must contain Pocket 2.1.0');
type TestDaemon = { proc: { spawnfile?: string; spawnargs?: string[]; stdin: { write: (value: string) => void }; kill: () => void; once: (name: string, callback: () => void) => void } };
let daemon: TestDaemon | null = null;
try {
  await provider.warmLocalDaemon();
  assert.equal(provider.localTtsDaemonReady(), true, 'artifact source must load an existing verified model/profile');
  daemon = (globalThis as typeof globalThis & { __cortexVoiceTtsRuntime?: { daemon?: TestDaemon | null } }).__cortexVoiceTtsRuntime?.daemon ?? null;
  assert.ok(daemon, 'the provider did not retain its own Pocket process');
  assert.equal(daemon.proc.spawnfile, selected.python);
  assert.ok(daemon.proc.spawnargs?.includes(selected.script), 'Pocket must execute the external script');
  const result = await provider.synthesizePcm({ text: 'Ready.' });
  assert.equal(result?.provider, 'local');
  const reader = result!.stream.getReader();
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 4 * 1024 * 1024) throw new Error('Unexpectedly large fixture PCM');
  }
  assert.ok(bytes > 0 && bytes % 2 === 0, 'a real framed PCM stream must be produced');
  console.log(JSON.stringify({ ok: true, component: 'tts', version: selected.version, pcmBytes: bytes }));
} finally {
  if (daemon?.proc) {
    const proc = daemon.proc;
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => { proc.kill(); resolve(); }, 2_000);
      proc.once('exit', () => { clearTimeout(timeout); resolve(); });
      try { proc.stdin.write(`${JSON.stringify({ op: 'close' })}\n`); } catch { proc.kill(); }
    });
  }
}
