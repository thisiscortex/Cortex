/**
 * Child process for scripts/verify-voice-single-instance.ts. Each mode prints
 * one JSON line and then stays alive (so the verifier can kill it) until
 * stdin closes. NODE_ENV=test and CORTEX_VOICE_TTS_ROOT are set by the parent.
 */
import fs from 'node:fs';
import path from 'node:path';

const [mode, arg] = process.argv.slice(2);
const hold = () => { process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); };
const emit = (value: unknown) => process.stdout.write(`${JSON.stringify({ pid: process.pid, mode, ...(value as object) })}\n`);
const emitAndHold = (value: unknown) => process.stdout.write(
  `${JSON.stringify({ pid: process.pid, mode, ...(value as object) })}\n`,
  hold,
);

if (mode === 'lock') {
  const { tryAcquireInstanceLock } = await import('../../lib/voice/tts-lock');
  const result = tryAcquireInstanceLock(arg);
  emit({ acquired: result.acquired, holder: result.acquired ? process.pid : result.holder.pid });
  hold();
} else if (mode === 'daemon') {
  const provider = await import('../../lib/voice/tts-provider');
  await provider.warmLocalDaemon();
  const stream = await provider.synthesizePcm({ text: 'hello', lang: 'en' });
  let bytes = 0;
  if (stream) {
    const reader = stream.stream.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; }
  }
  const status = provider.localTtsRuntimeStatus();
  emit({ ready: provider.localTtsDaemonReady(), bytes, state: status.state, reason: status.reason });
  hold();
} else if (mode === 'download') {
  const { startVoiceModelDownload } = await import('../../lib/voice/model-gate');
  const { createReleaseMockFetch, installFakeRuntime } = await import('./pocket-fixture');
  const options = JSON.parse(arg || '{}') as { logFile?: string; chunkDelayMs?: number; fixture: string };
  const fixture = JSON.parse(fs.readFileSync(options.fixture, 'utf8'));
  const fetchImpl = createReleaseMockFetch(fixture, { logFile: options.logFile, chunkDelayMs: options.chunkDelayMs });
  emit({ phase: 'started' });
  try {
    const state = await startVoiceModelDownload({
      consent: true, fetchImpl, release: fixture.release,
      ensureRuntime: async () => { installFakeRuntime(process.env.CORTEX_VOICE_TTS_ROOT!); },
      verifyOffline: async () => {},
    });
    emitAndHold({ phase: 'finished', gate: state.phase });
  } catch (error) {
    emitAndHold({ phase: 'failed', code: (error as { code?: string }).code, message: (error as Error).message });
  }
} else {
  throw new Error(`unknown mode ${mode}`);
}
void fs; void path;
