import React, { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { ChatShell } from '@/components/chat/ChatShell';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { useLocalTurnRenderer } from '@/components/session-workspace/hooks/useLocalTurnRenderer';
import type { ChatState, LocalTurnRenderer } from '@/components/session-workspace/types';
import { clearLiveTurnTail } from '@/lib/live-turn-tail';
import en from '@/messages/en.json';
import { installDeterministicAnimationFrame } from './deterministic-animation-frame';

const key = 'claude:live-thinking-fixture';
const wait = () => new Promise<void>((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
});
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
interface FixtureControl {
  renderer: LocalTurnRenderer;
  create: (key: string, nonVoiceAssistant?: boolean, ownsView?: () => boolean) => LocalTurnRenderer;
  switchKey: (key: string) => void;
  begin: (key?: string) => void;
  navigate: (key: string) => void;
  stop: (renderer: LocalTurnRenderer) => void;
  fail: (renderer: LocalTurnRenderer) => void;
  setReplacement: (value: 'none' | 'approval' | 'goal') => void;
  setExpanded: (value: boolean) => void;
  finish: () => Promise<void>;
}

function LiveThinkingFixture({ onReady }: { onReady: (control: FixtureControl) => void }) {
  const activeKeyRef = useRef<string | null>(key);
  const appendedSteerRowsRef = useRef(new Set<string>());
  const [chat, setChat] = useState<ChatState>({ title: 'Thinking fixture', meta: '', source: 'local',
    messages: [{ role: 'user', text: 'Inspect the repo' }], loading: false, error: null });
  const [streamingReply, setStreamingReply] = useState(false);
  const [active, setActive] = useState(true);
  const [displayKey, setDisplayKey] = useState(key);
  const [replacement, setReplacement] = useState<'none' | 'approval' | 'goal'>('none');
  const [expanded, setExpanded] = useState(false);
  const create = useLocalTurnRenderer({ activeKeyRef, appendedSteerRowsRef, setChat, setStreamingReply,
    setGoalByKey: () => {}, setGoalLiveStatus: () => {} });
  useLayoutEffect(() => {
    const renderer = create(key);
    const settle = (target: LocalTurnRenderer, error?: string) => {
      target.cancel();
      setStreamingReply(false);
      setActive(false);
      if (error) setChat((current) => ({ ...current, error }));
    };
    onReady({
      renderer,
      create,
      switchKey: (value) => { activeKeyRef.current = value; },
      begin: (value = key) => {
        activeKeyRef.current = value;
        setDisplayKey(value);
        setStreamingReply(false);
        setActive(true);
        setReplacement('none');
        setExpanded(false);
        setChat((current) => ({ ...current, error: null }));
      },
      navigate: (value) => {
        activeKeyRef.current = value;
        setDisplayKey(value);
        setStreamingReply(false);
        setActive(false);
      },
      stop: (target) => settle(target),
      fail: (target) => settle(target, 'FIXTURE_ERROR'),
      setReplacement,
      setExpanded,
      finish: async () => {
        await renderer.finish();
        setStreamingReply(false);
        setActive(false);
      },
    });
    return () => { renderer.cancel(); clearLiveTurnTail(key); };
    // One stream owns this mounted fixture; chat state updates must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <ChatShell
    {...chat}
    provider="claude"
    conversationKey={displayKey}
    responding={active}
    hideThinkingBubble={streamingReply}
    pendingApproval={replacement === 'approval' ? { kind: 'tool', title: 'Approve fixture tool' } : undefined}
    onApprovalDecision={replacement === 'approval' ? () => {} : undefined}
    goalLiveStatus={replacement === 'goal' ? { status: 'checking' } : undefined}
    keepTurnsExpanded={expanded}
  />;
}

export async function verifyLiveThinkingRenderer(assertions: string[]) {
  const restoreAnimationFrame = installDeterministicAnimationFrame();
  try {
  const host = document.createElement('div'); host.style.cssText = 'width:720px;height:600px;display:flex'; document.body.append(host);
  const reducedMotion = new URLSearchParams(window.location.search).has('reducedMotion');
  if (reducedMotion) host.style.setProperty('--cortex-accent-soft', 'rgb(1, 2, 3)');
  const root = createRoot(host);
  let resolveReady!: (control: FixtureControl) => void;
  const ready = new Promise<FixtureControl>((resolve) => { resolveReady = resolve; });
  root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><NativeViewOcclusionProvider>
    <LiveThinkingFixture onReady={resolveReady} />
  </NativeViewOcclusionProvider></NextIntlClientProvider>);
  try {
    const control = await ready;
    const { renderer } = control;
    const assertNoWaiting = (label: string) => {
      check(!host.querySelector('.thinking-bubble'), `${label}: fallback ThinkingBubble remained visible`);
      check(!host.querySelector('.active-turn-tail'), `${label}: active tail remained visible`);
      check(!host.querySelector('.streaming-dots'), `${label}: streaming dots remained visible`);
    };
    const assertTailWaiting = (label: string) => {
      const tail = host.querySelector('.active-turn-tail');
      check(tail, `${label}: active tail is missing`);
      check(!host.querySelector('.thinking-bubble'), `${label}: fallback ThinkingBubble duplicated the tail indicator`);
      check(tail.querySelectorAll('.active-turn').length === 1, `${label}: expected one active turn row`);
      check(tail.querySelectorAll('.active-turn .avatar').length === 1, `${label}: expected one active assistant avatar`);
      const statuses = tail.querySelectorAll<HTMLElement>('.streaming-dots[role="status"]');
      check(statuses.length === 1, `${label}: expected one tail-owned waiting status`);
      check(statuses[0].getAttribute('aria-label') === en.chat.generatingReply, `${label}: waiting status lost its accessible name`);
      check(statuses[0].querySelectorAll('.dot').length === 3, `${label}: waiting status must contain three dots`);
      if (reducedMotion) {
        check(window.matchMedia('(prefers-reduced-motion: reduce)').matches, 'Reduced-motion media emulation is inactive');
        for (const dot of statuses[0].querySelectorAll<HTMLElement>('.dot')) {
          const style = getComputedStyle(dot);
          check(style.animationName === 'none', 'Reduced-motion waiting dot is still animated');
          check(style.backgroundColor === 'rgb(1, 2, 3)', 'Reduced-motion waiting dot lost its active accent');
        }
      }
    };
    const assertExpandedTailWaiting = (label: string) => {
      const tail = host.querySelector('.active-turn-tail');
      check(tail, `${label}: active tail is missing`);
      check(!host.querySelector('.thinking-bubble'), `${label}: fallback ThinkingBubble duplicated the tail indicator`);
      check(tail.querySelectorAll('.msg.assistant .avatar').length === 1, `${label}: expected one active assistant avatar`);
      const status = tail.querySelector<HTMLElement>('.streaming-dots[role="status"]');
      check(status && tail.querySelectorAll('.streaming-dots[role="status"]').length === 1, `${label}: expected one expanded waiting status`);
      check(status.querySelectorAll('.dot').length === 3, `${label}: expanded waiting status must contain three dots`);
    };

    await wait();
    const initialThinking = host.querySelector('.thinking-bubble');
    check(initialThinking?.closest('.msg.assistant')?.querySelectorAll('.avatar').length === 1, 'Initial wait state did not show one assistant avatar');
    check(initialThinking?.querySelectorAll('.dot').length === 3, 'Initial wait state did not show three dots');
    renderer.handle({ type: 'message' });
    renderer.handle({ type: 'thinking', text: 'Reading ', blockId: 'claude:1:0' });
    await wait();
    assertTailWaiting('Thinking activity');
    const first = host.querySelector('[data-reasoning-text]');
    check(first && first.textContent?.includes('Reading'), 'First Claude thinking chunk is not visible while the block is open');
    renderer.handle({ type: 'thinking', text: 'the repo.', blockId: 'claude:1:0' });
    await wait();
    check(renderer.snapshot().length === 1 && renderer.snapshot()[0].thinking === 'Reading the repo.', 'Chunks must join into one reasoning row');
    check(host.querySelector('[data-reasoning-text]') === first && first.textContent?.includes('Reading the repo.'), 'Partial thinking did not update the mounted reasoning row');
    renderer.handle({ type: 'thinking', text: 'Next block', blockId: 'claude:1:1' });
    renderer.handle({ type: 'tool', name: 'Bash', input: { command: 'ls', description: 'Inspect docs' } });
    await wait();
    assertTailWaiting('Tool-ending quiet frame');
    await wait();
    assertTailWaiting('Tool-ending persisted frame');
    renderer.handle({ type: 'message' });
    renderer.handle({ type: 'thinking', text: 'After tool', blockId: 'claude:1:0' });
    renderer.handle({ type: 'delta', text: 'Commentary' });
    await wait();
    assertTailWaiting('Later prose activity');
    renderer.handle({ type: 'thinking', text: 'After text', blockId: 'claude:1:0' });
    renderer.handle({ type: 'thinking', text: 'Legacy full block' });
    renderer.handle({ type: 'thinking', text: 'Another legacy block' });
    const rows = renderer.snapshot();
    check(rows.map((row) => row.thinking || (row.toolUses ? 'tool' : row.text)).join('|') ===
      'Reading the repo.|Next block|tool|After tool|Commentary|After text|Legacy full block|Another legacy block', 'Thinking merged across message/tool/text/block boundaries or changed legacy providers');
    await wait();
    assertTailWaiting('Later thinking activity');
    check(host.querySelector('[data-tool-group-toggle]')?.getAttribute('aria-expanded') === 'false', 'Thinking updates auto-expanded tools');
    renderer.handle({ type: 'tool', name: 'Read', input: { file_path: 'docs/FEATURES.md' } });
    await wait();
    assertTailWaiting('Second tool-ending quiet frame');
    renderer.complete('Final result');
    await control.finish(); await wait();
    assertNoWaiting('Completed turn');
    check(host.querySelector('.turn-activity-toggle')?.getAttribute('aria-expanded') === 'false', 'Completed streamed thinking stays open');
    check(host.querySelector('.assistant-turn-final')?.textContent === 'Final result', 'Completion lost the final answer');
    host.querySelector<HTMLButtonElement>('.turn-activity-toggle')!.click(); await wait();
    check(host.querySelectorAll('[data-reasoning-text]').length === 6, 'Reopening completed work lost streamed reasoning');
    check(host.querySelector('[data-tool-group-toggle]')?.getAttribute('aria-expanded') === 'false', 'Reopening completed work auto-expanded tools');
    renderer.handle({ type: 'thinking', text: 'Late chunk', blockId: 'claude:1:0' });
    check(!renderer.snapshot().some((row) => row.thinking?.includes('Late chunk')), 'Terminal renderer accepted a late chunk');

    control.begin();
    const stopped = control.create(key);
    stopped.handle({ type: 'tool', name: 'Bash', input: { command: 'sleep 1' } });
    await wait();
    assertTailWaiting('Before Stop');
    control.stop(stopped);
    await wait();
    assertNoWaiting('Stop');
    stopped.handle({ type: 'thinking', text: 'Late after stop', blockId: 'stop:1' });
    check(stopped.snapshot()[0].toolUses?.[0]?.name === 'Bash', 'Stop discarded received tool activity');
    check(!stopped.snapshot().some((row) => row.thinking?.includes('Late after stop')), 'Stopped renderer accepted a late event');

    control.begin();
    const failed = control.create(key);
    failed.handle({ type: 'tool', name: 'Read', input: { file_path: 'AGENTS.md' } });
    await wait();
    assertTailWaiting('Before error');
    control.fail(failed);
    await wait();
    assertNoWaiting('Error');
    check(host.textContent?.includes('FIXTURE_ERROR'), 'Error terminal state was not rendered');
    failed.handle({ type: 'thinking', text: 'Late after error', blockId: 'error:1' });
    check(!failed.snapshot().some((row) => row.thinking?.includes('Late after error')), 'Failed renderer accepted a late event');

    control.begin();
    const replacement = control.create(key);
    replacement.handle({ type: 'tool', name: 'Bash', input: { command: 'pwd' } });
    await wait();
    assertTailWaiting('Before approval replacement');
    control.setReplacement('approval');
    await wait();
    check(!host.querySelector('.active-turn-tail .streaming-dots'), 'Approval state duplicated the generic tail wait indicator');
    check(host.querySelector('.approval-card'), 'Approval state did not replace the generic wait indicator');
    control.setReplacement('none');
    await wait();
    assertTailWaiting('After approval replacement');
    control.setReplacement('goal');
    await wait();
    check(!host.querySelector('.active-turn-tail .streaming-dots'), 'Goal state duplicated the generic tail wait indicator');
    check(host.querySelector('.goal-status-bubble .streaming-dots'), 'Checking goal did not replace the generic wait indicator');
    control.setReplacement('none');
    control.stop(replacement);
    await wait();
    assertNoWaiting('Replacement cleanup');

    control.begin();
    const questioning = control.create(key);
    questioning.handle({
      type: 'tool',
      name: 'AskUserQuestion',
      input: { questions: [{ question: 'Continue?', options: [{ label: 'Yes' }, { label: 'No' }] }] },
    });
    await wait();
    check(host.querySelector('.active-turn-tail .aq-summary'), 'Question summary did not replace the generic wait indicator');
    check(!host.querySelector('.active-turn-tail .streaming-dots'), 'Question summary duplicated the generic tail wait indicator');
    questioning.handle({ type: 'thinking', text: 'Resumed after answer', blockId: 'question:1' });
    await wait();
    assertTailWaiting('After question resolution');
    control.stop(questioning);
    await wait();
    assertNoWaiting('Question cleanup');

    control.begin();
    control.setExpanded(true);
    const expanded = control.create(key);
    expanded.handle({ type: 'tool', name: 'Read', input: { file_path: 'docs/INTERFACES.md' } });
    await wait();
    assertExpandedTailWaiting('Expanded tool-ending quiet frame');
    control.stop(expanded);
    await wait();
    assertNoWaiting('Expanded turn cleanup');

    control.begin();
    const steered = control.create(key);
    steered.handle({ type: 'tool', name: 'Bash', input: { command: 'git status --short' } });
    await wait();
    assertTailWaiting('Before steering');
    steered.interjectUserMessage({
      text: 'Check only the changed files',
      clientMessageId: 'steer-wait-fixture',
      timestamp: '2026-10-22T12:00:00.000Z',
    });
    steered.beginAssistantAfterSteer('steer-wait-fixture');
    await wait();
    const steeringWait = host.querySelector('.active-turn-tail .thinking-bubble');
    check(steeringWait?.closest('.msg.assistant')?.querySelectorAll('.avatar').length === 1, 'Steering quiet frame lost the assistant avatar');
    check(steeringWait?.querySelectorAll('.dot').length === 3, 'Steering quiet frame lost the three-dot wait indicator');
    check(!host.querySelector('.active-turn-tail .streaming-dots'), 'Steering quiet frame duplicated the tail wait indicator');
    steered.handle({ type: 'thinking', text: 'Continuing after steer', blockId: 'steer:1' });
    await wait();
    assertTailWaiting('Provider resumed after steering');
    control.stop(steered);
    await wait();
    assertNoWaiting('Steering cleanup');

    control.begin();
    const switched = control.create(key);
    switched.handle({ type: 'tool', name: 'Glob', input: { pattern: '*.tsx' } });
    await wait();
    assertTailWaiting('Before navigation');
    control.navigate('another-session');
    clearLiveTurnTail(key);
    await wait();
    assertNoWaiting('Navigation ownership loss');
    switched.handle({ type: 'thinking', text: 'Wrong session', blockId: 'switch:0' });
    check(switched.snapshot().length === 1
      && switched.snapshot()[0].toolUses?.[0]?.name === 'Glob'
      && !switched.snapshot().some((row) => row.thinking?.includes('Wrong session')), 'Thinking leaked after session navigation');
    switched.cancel();

    let ownerEpoch = 1;
    control.switchKey(key);
    const staleSameKey = control.create(key, false, () => ownerEpoch === 1);
    staleSameKey.handle({ type: 'thinking', text: 'Old A work', blockId: 'aba:0' });
    ownerEpoch = 2;
    control.switchKey('session-b');
    clearLiveTurnTail(key);
    control.switchKey(key);
    staleSameKey.interjectUserMessage({
      text: 'Duplicated user row',
      clientMessageId: 'stale-a-user',
      timestamp: '2026-10-16T04:30:11.720Z',
    });
    staleSameKey.handle({ type: 'thinking', text: 'Late A work', blockId: 'aba:1' });
    staleSameKey.cancel();
    check(staleSameKey.snapshot().length === 1, 'A stale A -> B -> A renderer accepted rows after losing its navigation epoch');
    await wait();
    check(!host.textContent?.includes('Duplicated user row') && !host.textContent?.includes('Late A work'), 'A stale same-key renderer republished or committed into the reopened session');

    root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC"><NativeViewOcclusionProvider>
      <ChatShell
        title="Registry working fixture"
        meta="/fixture"
        source="local"
        provider="codex"
        messages={[{ role: 'user', text: 'Still running elsewhere' }]}
        loading={false}
        error={null}
        conversationKey="registry-working"
        onSendMessage={async () => {}}
        sessionWorking
      />
    </NativeViewOcclusionProvider></NextIntlClientProvider>);
    await wait();
    const thinkingBubble = host.querySelector('.thinking-bubble');
    check(thinkingBubble?.closest('.msg.assistant')?.querySelector('.avatar'), 'Registry Working state did not show the assistant icon');
    check(thinkingBubble?.querySelectorAll('.dot').length === 3, 'Registry Working state did not show the three-dot animation');
    check(host.querySelector<HTMLTextAreaElement>('textarea')?.disabled === true, 'Registry Working state left the composer enabled');
    assertions.push('Claude live work keeps one accessible wait indicator through tool-ending quiet frames and clears it on completion, Stop, error and navigation; thinking boundaries and registry fallback remain intact');
  } finally {
    root.unmount(); host.remove(); clearLiveTurnTail(key);
  }
  } finally {
    restoreAnimationFrame();
  }
}
