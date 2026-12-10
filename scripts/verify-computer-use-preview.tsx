import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  isClaudeComputerUseTool,
  isCodexComputerUseIdentity,
  selectComputerUsePresentation,
  type ComputerUsePresentation,
} from '../lib/computer-use-presentation';
import {
  COMPUTER_USE_PREVIEW_MAX_BYTES,
  ComputerUsePreviewCache,
  cacheComputerUsePreview,
} from '../lib/computer-use-preview-cache';
import { computerUsePreviewEnabled, materializeComputerUseResult } from '../lib/computer-use-result';
import { applySessionStreamEvent, createInitialSessionStreamState } from '../lib/session-stream-reducer';
import { mergeTurnTranscript } from '../components/secondary-chat/mergeTurnTranscript';
import { GET as getPreview } from '../app/api/computer-use/preview/[id]/route';
import { readFeatureRecord } from '../lib/self-debug/feature-store';
import { buildDiagnosisPrompt } from '../lib/self-debug/diagnosis';
import { GET as captureFeatureIncident } from '../app/api/error-fix/incident/route';

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
const WEBP_BASE64 = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x04, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]).toString('base64');
const require = createRequire(import.meta.url);

function ids() {
  let value = 0;
  return () => `preview_id_${String(++value).padStart(8, '0')}`;
}

// Exact producer identities. Similar names from third-party MCP servers stay inert.
assert.equal(isCodexComputerUseIdentity('computer_control', 'computer_use'), true);
assert.equal(isCodexComputerUseIdentity('third_party', 'computer_use'), false);
assert.equal(isCodexComputerUseIdentity('computer_control', 'computer_use_extra'), false);
assert.equal(isClaudeComputerUseTool('computer_use'), true);
assert.equal(isClaudeComputerUseTool('mcp__computer_control__computer_use'), true);
assert.equal(isClaudeComputerUseTool('vendor__computer_use'), false);
assert.equal(isClaudeComputerUseTool('mcp__vendor__computer_use'), false);

const previousFlag = process.env.CORTEX_COMPUTER_USE_PREVIEW;
delete process.env.CORTEX_COMPUTER_USE_PREVIEW;
assert.equal(computerUsePreviewEnabled(), false);
process.env.CORTEX_COMPUTER_USE_PREVIEW = '1';
assert.equal(computerUsePreviewEnabled(), true);
if (previousFlag === undefined) delete process.env.CORTEX_COMPUTER_USE_PREVIEW;
else process.env.CORTEX_COMPUTER_USE_PREVIEW = previousFlag;

// Strict image validation covers each supported MIME and rejects malformed input.
{
  const cache = new ComputerUsePreviewCache({ randomId: ids() });
  assert.ok(cache.put(PNG_BASE64, 'image/png'));
  assert.ok(cache.put(JPEG_BASE64, 'image/jpeg'));
  assert.ok(cache.put(WEBP_BASE64, 'image/webp'));
  assert.equal(cache.put(PNG_BASE64, 'image/gif'), null);
  assert.equal(cache.put('not-base64', 'image/png'), null);
  assert.equal(cache.put(JPEG_BASE64, 'image/png'), null);
  assert.equal(cache.put(Buffer.alloc(COMPUTER_USE_PREVIEW_MAX_BYTES + 1).toString('base64'), 'image/png'), null);
}

// TTL and LRU are deterministic; no wall-clock sleeps are used.
{
  let now = 1_000;
  const cache = new ComputerUsePreviewCache({ now: () => now, randomId: ids(), maxEntries: 2, ttlMs: 100 });
  const first = cache.put(PNG_BASE64, 'image/png')!;
  const second = cache.put(PNG_BASE64, 'image/png')!;
  assert.ok(cache.get(first.id), 'a read must touch the LRU entry');
  const third = cache.put(PNG_BASE64, 'image/png')!;
  assert.equal(cache.get(second.id), null, 'the least recently used frame must be evicted first');
  assert.ok(cache.get(first.id));
  assert.ok(cache.get(third.id));
  now = 1_101;
  assert.equal(cache.get(first.id), null, 'expired entries must be unavailable');
  assert.deepEqual(cache.stats(), { entries: 0, bytes: 0 });
}

{
  const frameBytes = Buffer.from(PNG_BASE64, 'base64').length;
  const cache = new ComputerUsePreviewCache({ randomId: ids(), maxEntries: 10, maxTotalBytes: frameBytes * 2 });
  const first = cache.put(PNG_BASE64, 'image/png')!;
  cache.put(PNG_BASE64, 'image/png');
  cache.put(PNG_BASE64, 'image/png');
  assert.equal(cache.get(first.id), null, 'the global byte cap must evict the oldest frame');
  assert.equal(cache.stats().bytes, frameBytes * 2);
}

// The result materializer projects only allowlisted metadata and a small cache reference.
const capture = materializeComputerUseResult({
  source: 'codex',
  input: { action: 'capture', mode: 'vision', pid: 42, windowId: 7 },
  content: [
    { type: 'image', data: PNG_BASE64, mimeType: 'image/png' },
    { type: 'text', text: JSON.stringify({
      action: 'capture', mode: 'vision', verdict: 'done', code: 'cua_capture_image',
      ax: 'must not cross', title: 'Private window', typedText: 'secret',
    }) },
  ],
})!;
assert.equal(capture.action, 'capture');
assert.equal(capture.phase, 'completed');
assert.equal(capture.verdict, 'done');
assert.ok(capture.preview);
const serializedCapture = JSON.stringify(capture);
assert.ok(!serializedCapture.includes(PNG_BASE64));
assert.ok(!serializedCapture.includes('Private window'));
assert.ok(!serializedCapture.includes('secret'));
assert.ok(!serializedCapture.includes('must not cross'));
assert.ok(capture.diagnostic);
const successfulIncident = {
  version: 2 as const,
  incidentId: capture.diagnostic!.incidentId,
  target: { feature: 'computer-use-preview' as const, operationId: capture.diagnostic!.operationId },
  capturedAt: Date.now(),
};
const successfulEvidence = readFeatureRecord(successfulIncident)!;
assert.equal(successfulEvidence.state, 'succeeded');
assert.equal(successfulEvidence.timeline.find((stage) => stage.stage === 'provider_result')?.facts.source, 'codex');
assert.doesNotMatch(JSON.stringify(successfulEvidence), /iVBOR|Private window|secret|must not cross/);
const diagnosisPrompt = buildDiagnosisPrompt('PRIVATE_RENDERER_FAILURE', successfulIncident);
assert.match(diagnosisPrompt, /Cortex Computer Use live preview/);
assert.match(diagnosisPrompt, /cache stages/);
assert.doesNotMatch(diagnosisPrompt, /PRIVATE_RENDERER_FAILURE|iVBOR/);
const capturedResponse = await captureFeatureIncident(new Request(
  `http://127.0.0.1/api/error-fix/incident?feature=computer-use-preview&operationId=${capture.diagnostic!.operationId}&incidentId=${capture.diagnostic!.incidentId}`,
  { headers: { 'x-cortex-meta-model-api': '1' } },
));
assert.equal(capturedResponse.status, 200);
const capturedIncident = (await capturedResponse.json()).incident;
assert.equal(capturedIncident.target.feature, 'computer-use-preview');
assert.equal(capturedIncident.target.operationId, capture.diagnostic!.operationId);

const failed = materializeComputerUseResult({
  source: 'codex',
  input: { action: 'capture', mode: 'som' },
  content: [{ type: 'text', text: JSON.stringify({ action: 'capture', mode: 'som', code: 'cua_capture_no_image' }) }],
  failed: true,
})!;
assert.equal(failed.phase, 'failed');
assert.equal(failed.preview, undefined);

// Codex app-server code mode can flatten the exact CallToolResult into one
// text block. This captured wire shape must materialize the same frame without
// opening a generic JSON tool-output path.
const flattenedCapture = materializeComputerUseResult({
  source: 'codex',
  input: { action: 'capture', mode: 'vision' },
  content: [{
    type: 'text',
    text: JSON.stringify({
      content: [
        { type: 'image', data: PNG_BASE64, mimeType: 'image/png' },
        { type: 'text', text: JSON.stringify({ action: 'capture', mode: 'vision', verdict: 'done', code: 'cua_capture_image' }) },
      ],
      isError: false,
    }),
  }],
})!;
assert.equal(flattenedCapture.phase, 'completed');
assert.equal(flattenedCapture.verdict, 'done');
assert.ok(flattenedCapture.preview);
assert.ok(!JSON.stringify(flattenedCapture).includes(PNG_BASE64));
const genericJsonOutput = materializeComputerUseResult({
  input: { action: 'capture', mode: 'vision' },
  content: [{ type: 'text', text: JSON.stringify({
    content: [{ type: 'image', data: PNG_BASE64, mimeType: 'image/png' }],
    extra: 'not-an-exact-call-tool-result',
  }) }],
})!;
assert.equal(genericJsonOutput.preview, undefined, 'generic JSON tool output must not be unwrapped');

const invalidProjection = materializeComputerUseResult({
  source: 'codex',
  input: { action: 'capture', mode: 'vision' },
  content: [
    { type: 'image', data: JPEG_BASE64, mimeType: 'image/png' },
    { type: 'text', text: JSON.stringify({ action: 'capture', mode: 'vision', verdict: 'done', code: 'cua_capture_image' }) },
  ],
})!;
assert.equal(invalidProjection.preview, undefined);
assert.ok(invalidProjection.diagnostic);
const invalidEvidence = readFeatureRecord({
  version: 2,
  incidentId: invalidProjection.diagnostic!.incidentId,
  target: { feature: 'computer-use-preview', operationId: invalidProjection.diagnostic!.operationId },
  capturedAt: Date.now(),
})!;
assert.equal(invalidEvidence.state, 'failed');
assert.equal(invalidEvidence.timeline.at(-1)?.facts.code, 'computer_use_preview_invalid_image');

const { sanitizeEvent } = require('../electron/observability/policy.js') as { sanitizeEvent: (event: unknown) => any };
const projectedSentry = sanitizeEvent({
  tags: { runtime: 'next', operation: 'background', code: 'computer_use_preview_invalid_image' },
  exception: { values: [{ type: 'Error', value: 'PRIVATE_SCREEN_BYTES', stacktrace: { frames: [
    { filename: path.join(process.cwd(), 'lib/computer-use-result.ts'), lineno: 1, colno: 1 },
  ] } }] },
});
assert.equal(projectedSentry.tags.code, 'computer_use_preview_invalid_image');
assert.equal(projectedSentry.tags.category, 'defect');
assert.doesNotMatch(JSON.stringify(projectedSentry), /PRIVATE_SCREEN_BYTES|iVBOR/);

// Reducer attachment is immutable, works across message boundaries, and keeps MCP-UI independent.
{
  let state = createInitialSessionStreamState();
  state = applySessionStreamEvent(state, {
    type: 'tool', name: 'computer_use', input: {}, id: 'capture-1',
    computerUse: { action: 'capture', mode: 'vision', phase: 'running' },
  }, 'http://localhost').state;
  state = applySessionStreamEvent(state, { type: 'message' }, 'http://localhost').state;
  state = applySessionStreamEvent(state, {
    type: 'tool_result', toolUseId: 'capture-1', computerUse: capture,
    ui: { id: 'ui-id', uri: 'ui://computer/demo' },
  }, 'http://localhost').state;
  const attached = state.messages.flatMap((message) => message.toolUses).find((tool) => tool.id === 'capture-1')!;
  assert.equal(attached.computerUse?.preview?.id, capture.preview?.id);
  assert.equal(attached.ui?.uri, 'ui://computer/demo');
  const merged = mergeTurnTranscript([], {
    ...state,
    userMessage: { text: 'Use the computer', timestamp: new Date().toISOString() },
  });
  assert.equal(merged.flatMap((message) => message.toolUses ?? []).find((tool) => tool.id === 'capture-1')?.computerUse?.preview?.id, capture.preview?.id);

  const before = JSON.stringify(state.messages);
  state = applySessionStreamEvent(state, {
    type: 'tool_result', toolUseId: 'missing', computerUse: capture,
  }, 'http://localhost').state;
  assert.equal(JSON.stringify(state.messages), before, 'an unmatched result must remain inert');
}

// Selector keeps the latest evidence while a later mutation is running, then identifies verification capture.
{
  const captureDone: ComputerUsePresentation = capture;
  const mutation: ComputerUsePresentation = { action: 'click', phase: 'completed', verdict: 'verify_fresh_state' };
  const verifying: ComputerUsePresentation = { action: 'capture', mode: 'vision', phase: 'running' };
  const messages = [{ toolUses: [
    { computerUse: captureDone },
    { computerUse: mutation },
    { computerUse: verifying },
  ] }];
  const selection = selectComputerUsePresentation(messages)!;
  assert.equal(selection.current, verifying);
  assert.equal(selection.preview?.id, capture.preview?.id);
  assert.equal(selection.verificationCapture, true);
  assert.equal(selectComputerUsePresentation([{ toolUses: [
    { computerUse: captureDone },
    { computerUse: mutation },
    { computerUse: { ...captureDone, preview: { ...captureDone.preview!, id: 'fresh_preview_frame' } } },
  ] }])?.verificationCapture, true, 'a completed fresh capture must still be labelled as verification');
}

// The same-origin route returns exact cached bytes and privacy headers.
{
  const reference = cacheComputerUsePreview(PNG_BASE64, 'image/png')!;
  const response = await getPreview(new Request(`http://localhost/api/computer-use/preview/${reference.id}`), {
    params: Promise.resolve({ id: reference.id }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(PNG_BASE64, 'base64'));
  const missing = await getPreview(new Request('http://localhost/api/computer-use/preview/missing_preview_id'), {
    params: Promise.resolve({ id: 'missing_preview_id' }),
  });
  assert.equal(missing.status, 404);
}

// Static ownership anchors catch an accidental move back into a coordinator or generic tool output path.
const activeTurnRow = fs.readFileSync(path.join(process.cwd(), 'components/chat/composites/ActiveTurnRow.tsx'), 'utf8');
assert.match(activeTurnRow, /<ComputerUsePreview messages=\{messages\}/);
const previewComponent = fs.readFileSync(path.join(process.cwd(), 'components/computer-use/ComputerUsePreview.tsx'), 'utf8');
assert.match(previewComponent, /selectComputerUsePresentation\(messages\)/);
assert.match(previewComponent, /<img/);
assert.match(previewComponent, /\/api\/computer-use\/preview\/\$\{encodeURIComponent\(preview\.id\)\}/);
assert.match(previewComponent, /role="status"/);
assert.match(previewComponent, /<FeatureErrorBlock/);
assert.ok(!fs.readFileSync(path.join(process.cwd(), 'lib/session-stream-events.ts'), 'utf8').includes('base64'));
const localeKeys = ['en', 'vi', 'fr'].map((locale) => Object.keys(
  JSON.parse(fs.readFileSync(path.join(process.cwd(), 'messages', `${locale}.json`), 'utf8')).computerUsePreview,
).sort());
assert.deepEqual(localeKeys[1], localeKeys[0]);
assert.deepEqual(localeKeys[2], localeKeys[0]);

console.log('PASS: computer-use preview is exact-tool scoped, memory bounded, reference-only, and shared by active-turn renderers');
