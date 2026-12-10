import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Opt-in: invokes the user's configured inference provider and public YouTube.
// All generated Brain artifacts and preferences stay in disposable owner state.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-live-'));
const oldProject = process.env.CORTEX_PROJECT_DIR;
const oldData = process.env.CORTEX_DATA_DIR;
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
const { loadSettings, saveSettings } = await import('../lib/settings');
// Choose the current verified provider explicitly in disposable settings.
saveSettings({ ...loadSettings(), defaultProvider: 'codex' });
const { POST } = await import('../app/api/cortex-tools/route');
const { registerApprovalTurn, unregisterApprovalTurn } = await import('../lib/approval-registry');
const { registerActiveTurn, unregisterActiveTurn } = await import('../lib/turn-control-registry');
const { mintInternalBrowserCapability, revokeInternalBrowserCapabilities } = await import('../lib/internal-browser-capability');
const origin = 'http://localhost:3100';
const sessionId = `brain-live-session-${process.pid}`;
const turnId = `brain-live-turn-${process.pid}`;
const capability = mintInternalBrowserCapability(sessionId, origin);
registerApprovalTurn({ turnId, sessionId, send: () => {} });
registerActiveTurn({ turnId, sessionId, provider: 'codex', slug: 'brain-live-fixture' });
const deadline = Date.now() + 5 * 60 * 1000;
const pending = new Set<string>();
const created = new Set<string>();
async function call(tool: string, args: Record<string, unknown> = {}) {
  const response = await POST(new Request(`${origin}/api/cortex-tools`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId }, body: JSON.stringify({ tool, arguments: args }) }));
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(`${tool}: HTTP ${response.status} ${body.code || ''} ${body.error || ''}`);
  return body;
}
async function build(args: Record<string, unknown>) {
  const started = await call('brain_build_start', args);
  const jobId = started.operation.jobId;
  pending.add(jobId);
  let lastPhase = '';
  while (Date.now() < deadline) {
    const { operation } = await call('brain_build_status', { jobId });
    if (operation.phase !== lastPhase) { lastPhase = operation.phase; console.log(`Live ${args.kind} build: ${operation.phase}`); }
    if (operation.status === 'completed') {
      pending.delete(jobId);
      const id = operation.perspective.id;
      created.add(id);
      const readback = await call('brain_read', { id });
      assert(readback.markdown.length >= 500);
      assert(readback.perspective.principles.length >= 3);
      assert(readback.sources.length >= 1);
      const preferences = await call('brain_preferences_get');
      assert(preferences.preferences.pinnedIds.includes(id));
      assert.equal(readback.sources.some((source: Record<string, unknown>) => 'transcriptFile' in source), false);
      await call('brain_delete', { id });
      created.delete(id);
      console.log(`Live ${args.kind} build/read/pin/delete passed.`);
      return;
    }
    if (operation.status === 'failed' || operation.status === 'cancelled') {
      pending.delete(jobId);
      throw new Error(`Live ${args.kind} build ${operation.status}: ${operation.error || 'unknown error'}`);
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('Live Brain verification exceeded the five minute deadline.');
}
let manualPassed = false;
let youtubePassed = false;
try {
  await build({ requestId: 'manual-live-1', kind: 'manual', name: 'Evidence Engineer Fixture', categories: ['operators'], sources: [{ title: 'Fixture operating principles', transcript: [
    'I work as an engineer who makes decisions using observable evidence. When a proposal arrives I first state the user outcome and the assumptions that make the proposal useful. I distinguish measured facts from guesses and say when evidence is missing.',
    'For expensive or irreversible decisions, I compare at least two alternatives, estimate the downside, and run a small reversible experiment against the riskiest assumption. I define the success metric and stop condition before collecting data so that results can change my mind.',
    'When an experiment contradicts my preferred plan I revise the plan rather than dismiss the measurement. One anecdote is weak evidence. Repeated observations from independent sources increase confidence, but disagreement deserves investigation rather than averaging away.',
    'For routine reversible changes I act quickly and review the result. For high-impact changes I invest more in validation and rollback. The same tradeoff applies to product work, operations and everyday choices; the technique matters more than the original domain.',
    'I explain constraints plainly, retain source attribution and uncertainty, and avoid pretending I know private facts. My strengths are problem decomposition, identifying failure modes, and making testable plans. My weakness is that measurement can be costly, so I balance the value of more evidence against delay.'
  ].join('\n\n') }] });
  manualPassed = true;
  if (Date.now() + 30_000 >= deadline) throw new Error('No time remains for the bounded YouTube gate.');
  const channelUrl = 'https://www.youtube.com/@neilpatel';
  const { scan } = await call('brain_youtube_scan', { channelUrl });
  assert(scan.videos.length > 0);
  console.log(`Live YouTube scan passed: ${scan.videos.length} candidates.`);
  await build({ requestId: 'youtube-live-1', kind: 'youtube', name: 'Public Channel Fixture', categories: ['marketers'], channelUrl: scan.channelUrl, videoIds: [scan.videos[0].id] });
  youtubePassed = true;
  console.log('Brain live verification passed: real manual and public YouTube compiler through authenticated MCP POST.');
} catch (error) {
  console.error(`Brain live gate: manual=${manualPassed ? 'PASS' : 'FAIL'}, youtube=${youtubePassed ? 'PASS' : 'NOT QUALIFIED'}.`);
  throw error;
} finally {
  for (const jobId of pending) await call('brain_build_cancel', { jobId }).catch(() => {});
  for (const id of created) await call('brain_delete', { id }).catch(() => {});
  unregisterActiveTurn(turnId); unregisterApprovalTurn(turnId); revokeInternalBrowserCapabilities(sessionId);
  if (oldProject === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = oldProject;
  if (oldData === undefined) delete process.env.CORTEX_DATA_DIR; else process.env.CORTEX_DATA_DIR = oldData;
  fs.rmSync(root, { force: true, recursive: true });
}
