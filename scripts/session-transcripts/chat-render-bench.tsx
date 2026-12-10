import React, { Profiler, type ProfilerOnRenderCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import { ChatBody } from '../../components/chat/ChatBody';
import MarkdownMessage from '../../components/markdown/MarkdownMessage';
import { ActiveTurnTail } from '../../components/chat/ActiveTurnTail';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import type { ChatMessage } from '@/lib/types';

const host = document.createElement('main');
document.body.append(host);
const root = createRoot(host);
const wait = (ms = 0) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

interface CommitSample { count: number; totalMs: number; mounts: number; updates: number; }
function makeRecorder() {
  const samples = new Map<string, CommitSample>();
  const onRender: ProfilerOnRenderCallback = (id, phase, actualDuration) => {
    if (phase !== 'update' && phase !== 'mount') return;
    const sample = samples.get(id) ?? { count: 0, totalMs: 0, mounts: 0, updates: 0 };
    sample.count += 1;
    sample.totalMs += actualDuration;
    if (phase === 'mount') sample.mounts += 1;
    else sample.updates += 1;
    samples.set(id, sample);
  };
  return { samples, onRender };
}

function markdownBody(turn: number, paragraphs: number): string {
  const parts: string[] = [`## Turn ${turn} report`, ''];
  for (let p = 0; p < paragraphs; p += 1) {
    parts.push(
      `Paragraph ${p} with **bold**, *italic* and \`inline code\` plus a [link](https://example.com/${turn}/${p}).`,
      '',
      '```ts',
      `const answer_${turn}_${p} = ${turn * 1000 + p};`,
      'console.log(answer);',
      '```',
      '',
      '| col a | col b |',
      '| --- | --- |',
      `| ${turn} | ${p} |`,
      '',
      `- item one ${p}`,
      `- item two ${p}`,
      '',
    );
  }
  return parts.join('\n');
}

function buildTranscript(turns: number): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (let turn = 0; turn < turns; turn += 1) {
    messages.push({ role: 'user', text: `Question ${turn}: explain the tradeoffs in detail.`, timestamp: turn * 1000 } as ChatMessage);
    const assistant: ChatMessage = {
      role: 'assistant',
      text: markdownBody(turn, 3),
      timestamp: turn * 1000 + 1,
    } as ChatMessage;
    if (turn % 3 === 0) {
      assistant.toolUses = [{ name: 'read', input: { path: `/tmp/project/file-${turn}.ts` } }];
    }
    if (turn % 4 === 0) {
      assistant.thinking = `Considering turn ${turn}: first hypothesis, then refinement, then the final answer shape.`;
    }
    messages.push(assistant);
  }
  return messages;
}

function mount(node: React.ReactNode) {
  root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{node}</NextIntlClientProvider>,
  );
}

async function scenarioHistoryCommits(recorder: ReturnType<typeof makeRecorder>, transcript: ChatMessage[]) {
  const { samples, onRender } = recorder;
  let setMessages: ((updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => void) | null = null;
  function Harness() {
    const [messages, set] = React.useState<ChatMessage[]>([]);
    setMessages = set as typeof setMessages;
    return (
      <Profiler id="history" onRender={onRender}>
        <ChatBody messages={messages} loading={false} error={null} source="local" brand="openai" />
      </Profiler>
    );
  }
  mount(<Harness />);
  await wait(50);
  // Commit the transcript in 6 growing chunks to simulate turns landing.
  const chunk = Math.ceil(transcript.length / 6);
  for (let end = chunk; end <= transcript.length; end += chunk) {
    const slice = transcript.slice(0, end);
    setMessages!(() => slice);
    await wait(30);
  }
  const rows = host.querySelectorAll('[data-message-index]').length;
  const scrubbed = host.innerHTML
    .replace(/\sdata-reactroot="[^"]*"/g, '')
    .replace(/\sdata-reactid="[^"]*"/g, '');
  return { rows, expectedRows: transcript.length, domSnapshot: scrubbed };
}

async function scenarioFlagToggles(recorder: ReturnType<typeof makeRecorder>) {
  const { samples, onRender } = recorder;
  const transcript = buildTranscript(60);
  function Harness() {
    const [flags, setFlags] = React.useState({ streaming: false, waiting: false });
    (Harness as any).setFlags = setFlags;
    return (
      <Profiler id="flags" onRender={onRender}>
        <ChatBody
          messages={transcript}
          loading={false}
          error={null}
          source="local"
          brand="openai"
          streaming={flags.streaming}
          waiting={flags.waiting}
        />
      </Profiler>
    );
  }
  mount(<Harness />);
  await wait(50);
  const before = samples.get('flags')?.count ?? 0;
  for (let i = 0; i < 10; i += 1) {
    (Harness as any).setFlags({ streaming: i % 2 === 0, waiting: i % 2 === 1 });
    await wait(20);
  }
  const after = samples.get('flags');
  return { extraCommits: (after?.count ?? 0) - before };
}

async function scenarioUnrelatedRerender(recorder: ReturnType<typeof makeRecorder>) {
  const { samples, onRender } = recorder;
  const transcript = buildTranscript(60);
  function Harness() {
    const [tick, setTick] = React.useState(0);
    (Harness as any).setTick = setTick;
    return (
      <div data-tick={tick}>
        <Profiler id="unrelated" onRender={onRender}>
          <ChatBody
            messages={transcript}
            loading={false}
            error={null}
            source="local"
            brand="openai"
          />
        </Profiler>
      </div>
    );
  }
  mount(<Harness />);
  await wait(50);
  const before = samples.get('unrelated')?.count ?? 0;
  const beforeMs = samples.get('unrelated')?.totalMs ?? 0;
  for (let i = 0; i < 10; i += 1) {
    (Harness as any).setTick(i + 1);
    await wait(20);
  }
  const after = samples.get('unrelated');
  return {
    extraCommits: (after?.count ?? 0) - before,
    updateMs: (after?.totalMs ?? 0) - beforeMs,
  };
}

let trivialRenders = 0;
function Trivial({ x }: { x: number }) {
  trivialRenders += 1;
  return React.createElement('div', { 'data-trivial': x });
}
const MemoTrivial = React.memo(Trivial);

async function scenarioControlMemo(recorder: ReturnType<typeof makeRecorder>) {
  const { samples, onRender } = recorder;
  trivialRenders = 0;
  function Harness() {
    const [tick, setTick] = React.useState(0);
    (Harness as any).setTick = setTick;
    void tick;
    return (
      <Profiler id="control" onRender={onRender}>
        <MemoTrivial x={42} />
      </Profiler>
    );
  }
  mount(<Harness />);
  await wait(50);
  const before = samples.get('control')?.count ?? 0;
  const rendersBefore = trivialRenders;
  for (let i = 0; i < 10; i += 1) {
    (Harness as any).setTick(i + 1);
    await wait(20);
  }
  const after = samples.get('control');
  return { extraCommits: (after?.count ?? 0) - before, renders: trivialRenders - rendersBefore };
}

async function scenarioStreamingTail(recorder: ReturnType<typeof makeRecorder>, key: string, deltas: number, gapMs: number) {
  const { samples, onRender } = recorder;
  clearLiveTurnTail(key);
  mount(
    <Profiler id={`tail-${key}`} onRender={onRender}>
      <ActiveTurnTail
        conversationKey={key}
        source="local"
        brand="openai"
        baseUserCount={1}
        onTailUpdate={() => {}}
      />
    </Profiler>,
  );
  await wait(50);
  const text: string[] = [];
  for (let index = 1; index <= deltas; index += 1) {
    text.push(`chunk-${index} `);
    publishLiveTurnTail(key, [{ role: 'assistant', text: text.join('') } as ChatMessage]);
    if (index % gapMs === 0) await wait(0);
  }
  await wait(150);
  const shown = host.textContent ?? '';
  const tailSnapshot = host.innerHTML
    .replace(/\sdata-reactroot="[^"]*"/g, '')
    .replace(/\sdata-reactid="[^"]*"/g, '');
  clearLiveTurnTail(key);
  return { publishes: deltas, tailShowsFinal: shown.includes(`chunk-${deltas}`), tailSnapshot };
}

async function run() {
  const result: Record<string, unknown> = { ok: true, scenarios: {} as Record<string, unknown> };
  try {
    const transcript = buildTranscript(60);
    const recorder = makeRecorder();
    const history = await scenarioHistoryCommits(recorder, transcript);
    (result.scenarios as Record<string, unknown>).history = {
      ...history,
      commits: recorder.samples.get('history') ?? { count: 0, totalMs: 0 },
    };

    const recorder2 = makeRecorder();
    const tail = await scenarioStreamingTail(recorder2, 'bench-tail', 300, 10);
    (result.scenarios as Record<string, unknown>).tail = {
      ...tail,
      commits: recorder2.samples.get('tail-bench-tail') ?? { count: 0, totalMs: 0 },
    };

    const recorder3 = makeRecorder();
    const keys = Array.from({ length: 10 }, (_, i) => `bench-tail-${i}`);
    for (const key of keys) clearLiveTurnTail(key);
    const { createElement: _h } = React;
    mount(<>{keys.map((key) => (
      <Profiler key={key} id={`tail10-${key}`} onRender={recorder3.onRender}>
        <ActiveTurnTail conversationKey={key} source="local" brand="openai" baseUserCount={1} onTailUpdate={() => {}} />
      </Profiler>
    ))}</>);
    await wait(50);
    let publishes = 0;
    const perTail = 30;
    for (let round = 0; round < perTail; round += 1) {
      for (const key of keys) {
        publishLiveTurnTail(key, [{ role: 'assistant', text: `t-${key}-chunk-${round} ` } as ChatMessage]);
        publishes += 1;
      }
      await wait(0);
    }
    await wait(150);
    let tailCommits = 0;
    let tailMs = 0;
    for (const [id, sample] of recorder3.samples) {
      if (id.startsWith('tail10-')) {
        tailCommits += sample.count;
        tailMs += sample.totalMs;
      }
    }
    for (const key of keys) clearLiveTurnTail(key);
    (result.scenarios as Record<string, unknown>).tail10 = { publishes, tailCommits, tailMs };

    const recorder4 = makeRecorder();
    const flags = await scenarioFlagToggles(recorder4);
    (result.scenarios as Record<string, unknown>).flags = {
      ...flags,
      commits: recorder4.samples.get('flags') ?? { count: 0, totalMs: 0 },
    };

    const recorder0 = makeRecorder();
    const control = await scenarioControlMemo(recorder0);
    (result.scenarios as Record<string, unknown>).control = {
      ...control,
      commits: recorder0.samples.get('control') ?? { count: 0, totalMs: 0 },
    };

    const recorder6 = makeRecorder();
    const unrelated = await scenarioUnrelatedRerender(recorder6);
    (result.scenarios as Record<string, unknown>).unrelated = {
      ...unrelated,
      commits: recorder6.samples.get('unrelated') ?? { count: 0, totalMs: 0 },
    };

    const recorder5 = makeRecorder();
    const paras = Number(process.env.BENCH_MD_PARAS ?? 8);
    const fullText = markdownBody(0, paras);
    function MdHarness() {
      const [text, setText] = React.useState('');
      (MdHarness as any).setText = setText;
      return (
        <Profiler id="markdown" onRender={recorder5.onRender}>
          <MarkdownMessage text={text} streaming />
        </Profiler>
      );
    }
    mount(<MdHarness />);
    await wait(50);
    const step = Math.ceil(fullText.length / 50);
    for (let end = step; end <= fullText.length; end += step) {
      (MdHarness as any).setText(fullText.slice(0, end));
      await wait(0);
    }
    await wait(50);
    (result.scenarios as Record<string, unknown>).markdown = {
      commits: recorder5.samples.get('markdown') ?? { count: 0, totalMs: 0 },
      finalChars: fullText.length,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.stack || error.message : String(error) };
  }
  return result;
}

run().then((result) => {
  (window as any).__chatRenderBenchResult = result;
});
