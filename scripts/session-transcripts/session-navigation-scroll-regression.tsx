import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatMessage } from '@/lib/types';
import { ChatShell } from '@/components/chat/ChatShell';

const wait = (milliseconds = 0) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const transcript = (owner: string): ChatMessage[] => Array.from({ length: 18 }, (_, index) => ({
  role: index % 2 ? 'assistant' as const : 'user' as const,
  text: `${owner}-message-${index}`,
}));

/** A history open owns the shared scroll container and must start at its tail. */
export async function verifySessionNavigationScroll(assertions: string[]): Promise<void> {
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:220px;overflow-y:auto}.msg{display:block;min-height:44px}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const first = transcript('first');
  const cached = transcript('cached');
  const render = (key: string, epoch: number, messages: ChatMessage[]) => root.render(
    <ChatShell
      title="Navigation scroll fixture"
      meta="/renderer-fixture"
      source="local"
      provider="codex"
      messages={messages}
      loading={false}
      error={null}
      inputGate={<div />}
      conversationKey={key}
      conversationEpoch={epoch}
    />,
  );

  try {
    render('first-session', 1, first);
    await wait(100);
    const body = host.querySelector<HTMLElement>('#chat-body');
    check(body, 'navigation scroll fixture did not mount');

    // Model leaving the first session during a scrollbar/text-selection gesture.
    body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
    body.scrollTop = 80;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));

    // History previews publish their cached messages in the navigation render.
    render('cached-session', 2, cached);
    await wait(80);
    const distanceAfterSwitch = body.scrollHeight - body.scrollTop - body.clientHeight;
    check(distanceAfterSwitch <= 2, `cached session opened ${distanceAfterSwitch}px above its tail`);

    // Reopening the same key creates a new owner epoch and may reuse the exact
    // cached message array, so a messages-only passive effect cannot repair it.
    body.scrollTop = 60;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    render('cached-session', 3, cached);
    await wait(80);
    const distanceAfterReopen = body.scrollHeight - body.scrollTop - body.clientHeight;
    check(distanceAfterReopen <= 2, `same-session reopen stayed ${distanceAfterReopen}px above its tail`);

    assertions.push('history navigation clears stale gestures and opens cached or same-key sessions at the transcript tail');
  } finally {
    root.unmount();
    host.remove();
    style.remove();
  }
}
