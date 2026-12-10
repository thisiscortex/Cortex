import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Opt-in: reads one explicitly supplied speech fixture and calls real transcription.
const source = process.argv[2];
const expectFailure = process.argv.includes('--expect-failure');
if (!source || !path.isAbsolute(source)) throw new Error('Pass an absolute short speech audio file path.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-audio-live-'));
const previous = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = root;
const { POST } = await import('../app/api/cortex-tools/route');
const { registerApprovalTurn, unregisterApprovalTurn } = await import('../lib/approval-registry');
const { registerActiveTurn, unregisterActiveTurn } = await import('../lib/turn-control-registry');
const { mintInternalBrowserCapability, revokeInternalBrowserCapabilities } = await import('../lib/internal-browser-capability');
const origin = 'http://localhost:3100';
const sessionId = `brain-audio-live-${process.pid}`;
const turnId = `brain-audio-live-turn-${process.pid}`;
registerApprovalTurn({ turnId, sessionId, send: () => {} });
registerActiveTurn({ turnId, provider: 'codex', slug: 'audio-fixture', sessionId });
const capability = mintInternalBrowserCapability(sessionId, origin);
async function call(tool: string, args: Record<string, unknown>) {
  const response = await POST(new Request(`${origin}/api/cortex-tools`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId }, body: JSON.stringify({ tool, arguments: args }) }));
  const body = await response.json();
  assert.equal(response.status, 200, `Audio MCP failed: ${body.code || response.status}`);
  return body;
}
let jobId: string | undefined;
try {
  let { operation } = await call('brain_media_transcribe', { requestId: 'live-speech', filePath: fs.realpathSync(source) });
  jobId = operation.jobId;
  const deadline = Date.now() + 5 * 60_000;
  while (['queued', 'running'].includes(operation.status)) {
    if (Date.now() >= deadline) throw new Error('Real audio transcription deadline exceeded.');
    await new Promise(resolve => setTimeout(resolve, 500));
    ({ operation } = await call('brain_build_status', { jobId }));
  }
  if (expectFailure) {
    assert.equal(operation.status, 'failed', 'Unavailable backends must report failed.');
    assert.equal(operation.text, undefined, 'Failure must not publish a transcript.');
  } else {
    assert.equal(operation.status, 'completed', operation.error || 'Audio job did not complete.');
    assert.ok(typeof operation.text === 'string' && /compare.*evidence/i.test(operation.text), 'Expected recognizable speech fixture transcript.');
  }
  console.log(`Real audio MCP PASS: ${JSON.stringify({ jobId, status: operation.status, text: operation.text })}`);
} finally {
  if (jobId) await call('brain_build_cancel', { jobId }).catch(() => {});
  unregisterActiveTurn(turnId); unregisterApprovalTurn(turnId); revokeInternalBrowserCapabilities(sessionId);
  if (previous === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
}
