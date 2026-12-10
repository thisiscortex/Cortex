import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  advanceCodexIncrementalTranscriptState,
  createCodexIncrementalTranscriptState,
  normalizeCodexTranscriptRecordSource,
  snapshotCodexIncrementalTranscriptState,
  type CodexLineRecord,
} from '../lib/session-transcripts/codex-parser';
import { SessionTranscriptWorkerClient } from '../lib/session-transcripts/worker-probe';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './session-transcripts/line-reader.mjs';

const event = (type: string, payload: Record<string, unknown>, timestamp: string) => JSON.stringify({ type, timestamp, payload });
const REPRESENTATIVE_RECORD_BYTES = 8_665_802;

function multiImageToolOutputRecord(targetBytes: number): string {
  assert(targetBytes < MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
  const imageCount = 6;
  const record = {
    type: 'event_msg',
    timestamp: '2026-09-16T00:00:02.000Z',
    payload: {
      type: 'custom_tool_call_output',
      output: Array.from({ length: imageCount }, (_, index) => ({
        type: 'input_image',
        image_url: `data:image/png;base64,fixture-${index}:`,
      })),
    },
  };
  const fillBytes = targetBytes - Buffer.byteLength(JSON.stringify(record));
  assert(fillBytes >= 0);
  for (let index = 0, remaining = fillBytes; index < imageCount; index += 1) {
    const part = Math.floor(remaining / (imageCount - index));
    record.payload.output[index].image_url += 'A'.repeat(part);
    remaining -= part;
  }
  const line = JSON.stringify(record);
  assert.equal(Buffer.byteLength(line), targetBytes);
  return line;
}

function records(lines: readonly string[]): CodexLineRecord[] {
  let startByte = 0;
  return lines.map((line, recordOrdinal) => {
    const endByte = startByte + Buffer.byteLength(line, 'utf8') + 1;
    const record = { line, startByte, endByte, recordOrdinal };
    startByte = endByte;
    return record;
  });
}

const goldenLines = [
  event('turn_context', { session_id: 'incremental-session', cwd: '/fixture/incremental', model: 'gpt-incremental' }, '2026-09-16T00:00:00.001Z'),
  event('event_msg', { type: 'task_started', turn_id: 'turn-1' }, '2026-09-16T00:00:00.002Z'),
  event('response_item', { role: 'user', content: 'Bonjour 🌏' }, '2026-09-16T00:00:00.003Z'),
  event('response_item', { type: 'reasoning', turn_id: 'turn-1', summary: [{ text: 'late canonical reasoning' }] }, '2026-09-16T00:00:00.004Z'),
  event('response_item', { role: 'assistant', content: [{ type: 'function_call', name: 'fixture_tool', arguments: { value: '工具' } }] }, '2026-09-16T00:00:00.005Z'),
  event('event_msg', { type: 'mcp_tool_call_end', result: { Ok: { content: [{ type: 'text', text: 'ui result' }] } } }, '2026-09-16T00:00:00.006Z'),
  event('event_msg', { type: 'agent_reasoning', turn_id: 'turn-1', text: 'late canonical reasoning' }, '2026-09-16T00:00:00.007Z'),
  event('event_msg', { type: 'token_count', info: { model_context_window: 200_000, last_token_usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 30, total_tokens: 130 } } }, '2026-09-16T00:00:00.008Z'),
  event('response_item', { role: 'assistant', phase: 'final_answer', content: 'Terminé ✅' }, '2026-09-16T00:00:00.009Z'),
  event('event_msg', { type: 'task_complete', turn_id: 'turn-1' }, '2026-09-16T00:00:00.010Z'),
];

const goldenRecords = records(goldenLines);
const full = normalizeCodexTranscriptRecordSource({ records: () => goldenRecords });
for (const split of [0, 1, 3, 6, goldenRecords.length - 1, goldenRecords.length]) {
  const state = createCodexIncrementalTranscriptState();
  advanceCodexIncrementalTranscriptState(state, goldenRecords.slice(0, split));
  advanceCodexIncrementalTranscriptState(state, goldenRecords.slice(split));
  assert.deepEqual(snapshotCodexIncrementalTranscriptState(state), full, `full/incremental parity failed at record split ${split}`);
}


const unknownModelRecords = records([
  event('response_item', { role: 'assistant', model: 'known-model-a', content: 'Known A' }, '2026-09-28T00:00:00.000Z'),
  event('response_item', { role: 'user', cortex_model_unknown: true, content: 'Unknown turn' }, '2026-09-28T00:00:00.001Z'),
  event('response_item', { type: 'reasoning', cortex_model_unknown: true, summary: [{ text: 'Unknown model reasoning' }] }, '2026-09-28T00:00:00.002Z'),
  event('response_item', { role: 'assistant', cortex_model_unknown: true, content: 'Unknown answer' }, '2026-09-28T00:00:00.003Z'),
  event('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } } }, '2026-09-28T00:00:00.004Z'),
  event('response_item', { role: 'assistant', model: 'known-model-b', content: 'Known B' }, '2026-09-28T00:00:00.005Z'),
]);
const unknownModelFull = normalizeCodexTranscriptRecordSource({ records: () => unknownModelRecords });
assert.equal(unknownModelFull.messages.find((message) => message.text === 'Unknown answer')?.model, undefined);
assert.equal(unknownModelFull.messages.find((message) => message.thinking === 'Unknown model reasoning')?.model, undefined);
for (let split = 0; split <= unknownModelRecords.length; split++) {
  const state = createCodexIncrementalTranscriptState();
  advanceCodexIncrementalTranscriptState(state, unknownModelRecords.slice(0, split));
  advanceCodexIncrementalTranscriptState(state, unknownModelRecords.slice(split));
  assert.deepEqual(snapshotCodexIncrementalTranscriptState(state), unknownModelFull, `unknown model full/incremental parity at split ${split}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-incremental-'));
const fixture = path.join(root, 'large.jsonl');
const targetBytes = 50 * 1024 * 1024;
try {
  const partialFixture = path.join(root, 'partial-utf8.jsonl');
  const partialPrefix = `${goldenLines.slice(0, 2).join('\n')}\n`;
  const unicodeRecord = Buffer.from(`${event('response_item', { role: 'assistant', content: 'split emoji 🌏 and français' }, '2026-09-16T00:00:00.011Z')}\n`, 'utf8');
  const emojiStart = unicodeRecord.indexOf(Buffer.from('🌏', 'utf8'));
  assert(emojiStart > 0);
  const splitAt = emojiStart + 2;
  fs.writeFileSync(partialFixture, Buffer.concat([Buffer.from(partialPrefix), unicodeRecord.subarray(0, splitAt)]));
  const partialClient = new SessionTranscriptWorkerClient();
  try {
    const before = await partialClient.parseDigest({ filePath: partialFixture, allowedRoots: [root] });
    assert.equal(before.sourcePasses, 2);
    fs.appendFileSync(partialFixture, unicodeRecord.subarray(splitAt));
    const completed = await partialClient.parseDigest({ filePath: partialFixture, allowedRoots: [root] });
    assert.equal(completed.sourcePasses, 1);
    const oracleClient = new SessionTranscriptWorkerClient();
    try {
      const oracle = await oracleClient.parseDigest({ filePath: partialFixture, allowedRoots: [root] });
      assert.equal(completed.normalizedDigest, oracle.normalizedDigest, 'split UTF-8/half-line append diverged from full parsing');
      assert.equal(completed.messageCount, oracle.messageCount);
    } finally {
      await oracleClient.close();
    }
  } finally {
    await partialClient.close();
  }

  const prefix = `${goldenLines.join('\n')}\n`;
  const fillerLine = `${'x'.repeat(1023)}\n`;
  const chunks: string[] = [prefix];
  let bytes = Buffer.byteLength(prefix);
  while (bytes + Buffer.byteLength(fillerLine) <= targetBytes) {
    chunks.push(fillerLine);
    bytes += Buffer.byteLength(fillerLine);
  }
  if (bytes < targetBytes) chunks.push(`${'y'.repeat(targetBytes - bytes - 1)}\n`);
  fs.writeFileSync(fixture, chunks.join(''));
  assert.equal(fs.statSync(fixture).size, targetBytes);

  const client = new SessionTranscriptWorkerClient();
  try {
    const warmup = await client.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
    assert.equal(warmup.sourcePasses, 2);
    assert.equal(warmup.metrics.parseMode, 'full');

    const appendEvent = `${event('response_item', { role: 'assistant', phase: 'commentary', content: '64 KiB append canary 🌱' }, '2026-09-16T00:00:01.000Z')}\n`;
    const appendEventBytes = Buffer.byteLength(appendEvent);
    const appendBytes = 64 * 1024;
    assert(appendEventBytes < appendBytes);
    const append = `${appendEvent}${'z'.repeat(appendBytes - appendEventBytes - 1)}\n`;
    assert.equal(Buffer.byteLength(append), appendBytes);
    fs.appendFileSync(fixture, append);

    const incremental = await client.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
    assert.equal(incremental.sourcePasses, 1);
    assert.equal(incremental.metrics.parseMode, 'incremental');
    assert.equal(incremental.metrics.fallbackReason, null);
    assert.equal(incremental.metrics.appendBytesRead, incremental.sourceBytesRead);
    assert(incremental.sourceBytesRead <= appendBytes + 256 * 1024, `${incremental.sourceBytesRead} bytes exceeded Δ + 256 KiB`);
    assert.equal(incremental.metrics.incrementalAppendCount, 1);

    const largeAppend = `${multiImageToolOutputRecord(REPRESENTATIVE_RECORD_BYTES)}\n`;
    fs.appendFileSync(fixture, largeAppend);
    const largeIncremental = await client.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
    assert.equal(largeIncremental.sourcePasses, 1);
    assert.equal(largeIncremental.metrics.parseMode, 'incremental');
    assert.equal(largeIncremental.metrics.fallbackReason, null);
    assert.equal(largeIncremental.metrics.lineBytes, REPRESENTATIVE_RECORD_BYTES);
    assert.equal(largeIncremental.metrics.incrementalAppendCount, 2);
    assert.equal(largeIncremental.metrics.appendBytesRead, largeIncremental.sourceBytesRead);
    assert(
      largeIncremental.sourceBytesRead <= Buffer.byteLength(largeAppend) + 256 * 1024,
      `${largeIncremental.sourceBytesRead} bytes exceeded large Δ + 256 KiB`,
    );

    const oracleClient = new SessionTranscriptWorkerClient();
    try {
      const oracle = await oracleClient.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
      assert.equal(oracle.sourcePasses, 2);
      assert.equal(largeIncremental.normalizedDigest, oracle.normalizedDigest, 'large incremental append output diverged from a fresh full worker parse');
      assert.equal(largeIncremental.messageCount, oracle.messageCount);
      assert.equal(largeIncremental.openTurnCount, oracle.openTurnCount);
    } finally {
      await oracleClient.close();
    }

    const descriptor = fs.openSync(fixture, 'r+');
    try {
      const marker = Buffer.from('R');
      fs.writeSync(descriptor, marker, 0, marker.length, Math.floor(targetBytes / 2));
    } finally {
      fs.closeSync(descriptor);
    }
    const rewritten = await client.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
    assert.equal(rewritten.sourcePasses, 2);
    assert.equal(rewritten.metrics.parseMode, 'full');
    assert.equal(rewritten.metrics.fallbackReason, 'rewrite');
    assert.equal(rewritten.metrics.fullFallbackCounts.rewrite, 1);

    fs.truncateSync(fixture, targetBytes);
    const truncated = await client.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
    assert.equal(truncated.sourcePasses, 2);
    assert.equal(truncated.metrics.fallbackReason, 'truncation');
    assert.equal(truncated.metrics.fullFallbackCounts.truncation, 1);

    const replacement = path.join(root, 'replacement.jsonl');
    fs.copyFileSync(fixture, replacement);
    fs.renameSync(replacement, fixture);
    const rotated = await client.parseDigest({ filePath: fixture, allowedRoots: [root], maxBytes: 70 * 1024 * 1024 });
    assert.equal(rotated.sourcePasses, 2);
    assert.equal(rotated.metrics.fallbackReason, 'rotation');
    assert.equal(rotated.metrics.fullFallbackCounts.rotation, 1);
  } finally {
    await client.close();
  }
  console.log('Session transcript incremental parser verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
