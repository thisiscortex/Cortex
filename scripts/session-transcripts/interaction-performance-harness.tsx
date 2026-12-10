import React, { Profiler, useCallback, type ProfilerOnRenderCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { ActiveTurnTail } from '@/components/chat/ActiveTurnTail';
import { ChatBody } from '@/components/chat/ChatBody';
import { ChatInput } from '@/components/chat/composer/ChatComposer';
import { clearLiveTurnTail, liveTurnTailSnapshot, publishLiveTurnTail } from '@/lib/live-turn-tail';
import type { ChatMessage } from '@/lib/types';

declare global {
  interface Window {
    __sessionInteractionPerformanceResult?: unknown;
  }
}

const RUNS = 3;
const RUN_MS = 120_000;
const STREAM_INTERVAL_MS = 50;
const INPUT_INTERVAL_MS = 500;
const LOOP_INTERVAL_MS = 10;

function nearestRank(values: number[], percentile: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * percentile) - 1)] || 0;
}

function summary(values: number[]) {
  return {
    samples: values.length,
    p50: nearestRank(values, 0.5),
    p95: nearestRank(values, 0.95),
    p99: nearestRank(values, 0.99),
    max: values.length ? Math.max(...values) : 0,
  };
}

const activeKey = 'perf:codex:active';
const backgroundKey = 'perf:codex:background';
const receiptStarts: number[] = [];
const receiptPaint: number[] = [];

function Fixture({ commits }: { commits: Record<string, number> }) {
  const onRender: ProfilerOnRenderCallback = (id, phase) => {
    if (phase === 'update') commits[id] = (commits[id] || 0) + 1;
  };
  const onTailUpdate = useCallback(() => {
    const started = receiptStarts.shift();
    if (started !== undefined) receiptPaint.push(performance.now() - started);
  }, []);
  const completed: ChatMessage[] = [
    { role: 'user', text: 'completed user' },
    { role: 'assistant', text: 'completed assistant', phase: 'final_answer' },
  ];
  return <>
    <Profiler id="sidebar" onRender={onRender}><aside>Static sidebar</aside></Profiler>
    <Profiler id="completed" onRender={onRender}>
      <ChatBody messages={completed} loading={false} error={null} source="local" brand="openai" />
    </Profiler>
    <Profiler id="tail" onRender={onRender}>
      <ActiveTurnTail conversationKey={activeKey} source="local" brand="openai" baseUserCount={1} onTailUpdate={onTailUpdate} />
    </Profiler>
    <Profiler id="composer" onRender={onRender}>
      <ChatInput onSend={async () => {}} conversationKey={activeKey} provider="codex" />
    </Profiler>
  </>;
}

function streamedMessage(index: number, background = false): ChatMessage[] {
  const prefix = background ? 'BACKGROUND_CANARY' : 'active';
  const mode = index % 4;
  if (mode === 1) return [{ role: 'assistant', text: `${prefix} delta ${index}`, thinking: `thinking ${index}` }];
  if (mode === 2) return [{ role: 'assistant', text: `${prefix} tool ${index}`, toolUses: [{ name: 'fixture_tool', input: { index } }] }];
  if (mode === 3) return [
    { role: 'user', text: `${prefix} user boundary ${index}` },
    { role: 'assistant', text: `${prefix} answer ${index}` },
  ];
  return [{ role: 'assistant', text: `${prefix} delta ${index}` }];
}

async function measureRun(textarea: HTMLTextAreaElement, commits: Record<string, number>, run: number) {
  clearLiveTurnTail(activeKey);
  clearLiveTurnTail(backgroundKey);
  receiptStarts.length = 0;
  receiptPaint.length = 0;
  for (const key of Object.keys(commits)) commits[key] = 0;
  const inputPaint: number[] = [];
  const loopDelay: number[] = [];
  const longTasks: number[] = [];
  const observer = typeof PerformanceObserver === 'function'
    ? new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasks.push(entry.duration);
      })
    : null;
  try { observer?.observe({ entryTypes: ['longtask'] }); } catch { /* unsupported in this Electron runtime */ }

  let streamIndex = 0;
  const streamTimer = window.setInterval(() => {
    streamIndex += 1;
    receiptStarts.push(performance.now());
    publishLiveTurnTail(activeKey, streamedMessage(streamIndex));
    publishLiveTurnTail(backgroundKey, streamedMessage(streamIndex, true));
  }, STREAM_INTERVAL_MS);

  const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  if (!valueSetter) throw new Error('Textarea value setter is unavailable.');
  let inputIndex = 0;
  const inputTimer = window.setInterval(() => {
    inputIndex += 1;
    const started = performance.now();
    valueSetter.call(textarea, `run-${run}-draft-${inputIndex}`);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => inputPaint.push(performance.now() - started)));
  }, INPUT_INTERVAL_MS);

  let lastLoopSample = performance.now();
  const loopTimer = window.setInterval(() => {
    const now = performance.now();
    loopDelay.push(Math.max(0, now - lastLoopSample - LOOP_INTERVAL_MS));
    lastLoopSample = now;
  }, LOOP_INTERVAL_MS);

  await new Promise((resolve) => setTimeout(resolve, RUN_MS));
  window.clearInterval(streamTimer);
  window.clearInterval(inputTimer);
  window.clearInterval(loopTimer);
  await new Promise((resolve) => setTimeout(resolve, 100));
  observer?.disconnect();

  const input = summary(inputPaint);
  const receipt = summary(receiptPaint);
  const eventLoop = summary(loopDelay);
  const mediumTasks = longTasks.filter((duration) => duration >= 50 && duration < 100).length;
  const over100Tasks = longTasks.filter((duration) => duration >= 100).length;
  if (input.samples < 200) throw new Error(`Run ${run} captured only ${input.samples} input samples.`);
  if (receipt.samples < 2_000) throw new Error(`Run ${run} captured only ${receipt.samples} receipt samples.`);
  if (input.p95 > 100) throw new Error(`Run ${run} input-to-paint p95 ${input.p95.toFixed(2)} ms exceeded 100 ms.`);
  if (receipt.p95 > 100) throw new Error(`Run ${run} receipt-to-paint p95 ${receipt.p95.toFixed(2)} ms exceeded 100 ms.`);
  if (eventLoop.p95 >= 20 || eventLoop.p99 >= 50) throw new Error(`Run ${run} event-loop p95/p99 ${eventLoop.p95.toFixed(2)}/${eventLoop.p99.toFixed(2)} ms exceeded bounds.`);
  if (mediumTasks > 1 || over100Tasks > 0) throw new Error(`Run ${run} observed ${mediumTasks} 50–100 ms and ${over100Tasks} ≥100 ms long tasks.`);
  if (document.body.textContent?.includes('BACKGROUND_CANARY')) throw new Error('Background stream rendered into the visible conversation.');
  if (!liveTurnTailSnapshot(backgroundKey).messages.length) throw new Error('Background stream did not remain independently active.');
  if (commits.sidebar !== 0 || commits.completed !== 0) throw new Error(`Run ${run} streamed into stable regions: ${JSON.stringify(commits)}.`);
  return { run, streamEventsPerSession: streamIndex, input, receipt, eventLoop, mediumTasks, over100Tasks, commits: { ...commits } };
}

async function run() {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const commits: Record<string, number> = { sidebar: 0, completed: 0, tail: 0, composer: 0 };
  try {
    root.render(<Fixture commits={commits} />);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const textarea = host.querySelector('textarea');
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error('Production composer did not mount.');
    const runs = [];
    for (let index = 1; index <= RUNS; index += 1) runs.push(await measureRun(textarea, commits, index));
    window.__sessionInteractionPerformanceResult = { ok: true, runs };
  } catch (error) {
    window.__sessionInteractionPerformanceResult = { ok: false, error: error instanceof Error ? `${error.message}\n${error.stack || ''}` : String(error) };
  } finally {
    clearLiveTurnTail(activeKey);
    clearLiveTurnTail(backgroundKey);
    root.unmount();
    host.remove();
  }
}

void run();
