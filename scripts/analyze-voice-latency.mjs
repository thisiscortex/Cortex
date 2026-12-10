import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// Content-free voice diagnostics only. No transcript or provider rollout needed.
export function analyzeVoiceLatency(text) {
  const transcriptToRelay = [], dispatchToTool = [], relayToTool = [];
  const queueWait = [], executorPreparation = [];
  let handoffs = 0, missingTool = 0, failedHandoffs = 0;
  const calls = new Set();
  const starts = [];
  const groups = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line.includes('latency phase=relay-admitted')) {
      const call = line.match(/\bcall=(\S+)/)?.[1];
      const ms = Number(line.match(/\btranscriptToRelayMs=(-?\d+)/)?.[1]);
      if (call && !calls.has(call)) {
        calls.add(call);
        if (Number.isFinite(ms) && ms >= 0) transcriptToRelay.push(ms);
      }
    }
    if (line.includes('timeline start')) {
      const total = Number(line.match(/\btotal=([\d.]+)ms/)?.[1]);
      if (Number.isFinite(total)) starts.push(total);
    }
    if (!line.includes('timeline handoff')) continue;
    handoffs++;
    if (!line.includes('outcome=completed')) failedHandoffs++;
    const marks = Object.fromEntries([...line.matchAll(/\b(r\w*)=([\d.]+)ms/g)].map(m => [m[1], Number(m[2])]));
    if (marks.r1 !== undefined && marks.r0 !== undefined && marks.r1 >= marks.r0) queueWait.push(marks.r1 - marks.r0);
    if (marks.rDispatch !== undefined && marks.r1 !== undefined && marks.rDispatch >= marks.r1) executorPreparation.push(marks.rDispatch - marks.r1);
    const provider = line.match(/\bprovider=(\S+)/)?.[1] || 'unknown';
    const model = line.match(/\bmodel=(\S+)/)?.[1] || 'unknown';
    const reasoning = line.match(/\breasoning=(\S+)/)?.[1] || 'unknown';
    const key = `${provider}|${model}|${reasoning}`;
    const group = groups.get(key) || { provider, model, reasoning, handoffs: 0, failures: 0, missingTool: 0, samples: [] };
    groups.set(key, group);
    group.handoffs++;
    if (!line.includes('outcome=completed')) group.failures++;
    if (marks.rTool === undefined) group.missingTool++;
    else if (marks.rDispatch !== undefined && marks.rTool >= marks.rDispatch) group.samples.push(marks.rTool - marks.rDispatch);
    if (marks.rTool === undefined) { missingTool++; continue; }
    relayToTool.push(marks.rTool);
    if (marks.rDispatch !== undefined && marks.rTool >= marks.rDispatch) dispatchToTool.push(marks.rTool - marks.rDispatch);
  }
  const stats = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = p => sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] : null;
    return { n: sorted.length, p50Ms: percentile(.5), p95Ms: percentile(.95) };
  };
  return {
    basis: 'Server final-transcript receipt is a proxy, not acoustic end of speech. rTool is an actual executor tool event. No-tool handoffs may be valid answers.',
    start: stats(starts), transcriptToRelay: stats(transcriptToRelay),
    relayAdmissionToFirstTool: stats(relayToTool), providerDispatchToFirstTool: stats(dispatchToTool),
    queueWait: stats(queueWait), executorPreparation: stats(executorPreparation),
    handoffs, handoffsWithoutToolMeasurement: missingTool, noncompletedHandoffs: failedHandoffs,
    byExecutor: [...groups.values()].map(({ samples, ...group }) => ({ ...group, dispatchToFirstTool: stats(samples) })),
    acousticEndpointToRelay: { n: 0, reason: 'Not established by server logs; use renderer-local monotonic events only when endpoint is exposed.' },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) { console.error('Usage: node scripts/analyze-voice-latency.mjs <voice-log>'); process.exitCode = 1; }
  else console.log(JSON.stringify(analyzeVoiceLatency(fs.readFileSync(process.argv[2], 'utf8')), null, 2));
}
