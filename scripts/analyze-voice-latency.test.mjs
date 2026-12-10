import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVoiceLatency } from './analyze-voice-latency.mjs';

test('missing observations stay missing and executor configurations stay separate', () => {
  const report = analyzeVoiceLatency([
    'latency phase=relay-admitted call=a transcriptToRelayMs=120',
    'latency phase=relay-admitted call=a transcriptToRelayMs=120',
    'latency phase=relay-admitted call=b transcriptToRelayMs=-1',
    'timeline handoff outcome=completed rDispatch=20ms rTool=620ms provider=codex model=one reasoning=high',
    'timeline handoff outcome=completed rDispatch=30ms rTool=330ms provider=codex model=one reasoning=low',
    'timeline handoff outcome=failed rDispatch=10ms provider=claude model=two reasoning=high',
  ].join('\n'));
  assert.equal(report.transcriptToRelay.n, 1, 'duplicate delivery is not another timing sample');
  assert.equal(report.handoffs, 3);
  assert.equal(report.handoffsWithoutToolMeasurement, 1);
  assert.equal(report.noncompletedHandoffs, 1);
  assert.equal(report.byExecutor.length, 3, 'reasoning changes must not be pooled into a claimed improvement');
  assert.equal(report.byExecutor.find(g => g.reasoning === 'high' && g.provider === 'codex').dispatchToFirstTool.p50Ms, 600);
  assert.equal(report.byExecutor.find(g => g.provider === 'claude').dispatchToFirstTool.p50Ms, null);
  assert.equal(report.acousticEndpointToRelay.n, 0, 'transcript proxy is not acoustic evidence');
});

test('empty logs never fabricate zero-latency success', () => {
  const report = analyzeVoiceLatency('');
  assert.deepEqual(report.providerDispatchToFirstTool, { n: 0, p50Ms: null, p95Ms: null });
  assert.deepEqual(report.byExecutor, []);
});
