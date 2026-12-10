import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-passive-voice-'));
process.env.CORTEX_PROJECT_DIR = scratch;
process.env.CORTEX_OPENAI_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.CORTEX_ELEVENLABS_API_KEY = '';
process.env.ELEVENLABS_API_KEY = '';
try {
  const [{ GET }, { localTtsDaemonReady }] = await Promise.all([
    import('../app/api/voice/capability/route'),
    import('../lib/voice/tts-provider'),
  ]);
  assert.equal(localTtsDaemonReady(), false);
  const response = await GET(new Request('http://127.0.0.1:39987/api/voice/capability?engine=local&fallback=local'));
  assert.equal(response.status, 200);
  const capability = await response.json();
  assert.equal(capability.mode, 'stt-tts');
  assert.equal(capability.tts, 'none', 'passive discovery must not claim cold Pocket is already playing');
  assert.equal(localTtsDaemonReady(), false, 'passive discovery must not start Pocket');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(localTtsDaemonReady(), false, 'no asynchronous Pocket prewarm may follow the response');
  const refused = await GET(new Request('http://127.0.0.1:39987/api/voice/capability?engine=local&fallback=local&warm=1&lease=b1a6e7c4-310e-4e01-a2c8-41ad35d68937'));
  assert.equal(refused.status, 403, 'a link or cross-origin GET cannot warm Pocket');
  assert.equal(localTtsDaemonReady(), false);
  console.log('passive voice capability left local TTS dormant');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
