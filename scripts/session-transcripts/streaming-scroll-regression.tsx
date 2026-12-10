import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatMessage } from '@/lib/types';
import { ChatShell } from '@/components/chat/ChatShell';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import { installDeterministicAnimationFrame } from './deterministic-animation-frame';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const reply = (lines: number): ChatMessage[] => [{
  role: 'assistant',
  text: Array.from({ length: lines }, (_, index) => `streamed-line-${index}`).join('\n\n'),
}];

/** Scrolling up past the follow threshold while a reply streams must stop the tail from yanking the reader back. */
export async function verifyStreamingScrollRelease(assertions: string[]): Promise<void> {
  const restoreAnimationFrame = installDeterministicAnimationFrame();
  try {
  const conversationKey = 'streaming-scroll-fixture';
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:220px;overflow-y:auto}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const messages: ChatMessage[] = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 ? 'assistant' as const : 'user' as const,
    text: `history-${index}`,
  }));
  clearLiveTurnTail(conversationKey);
  try {
    root.render(<ChatShell title="Streaming scroll fixture" meta="/renderer-fixture" source="local" provider="codex"
      messages={messages} loading={false} error={null} inputGate={<div />} conversationKey={conversationKey} responding />);
    await wait(100);
    const body = host.querySelector<HTMLElement>('#chat-body');
    assert(body, 'streaming scroll fixture did not mount');
    const distance = () => body.scrollHeight - body.scrollTop - body.clientHeight;
    let lines = 20;
    const stream = async () => {
      // Keep one synthetic token batch smaller than the 80px follow band so
      // this fixture measures the reader's 30px gesture, not a 5-paragraph
      // layout jump that independently moves the viewport outside the band.
      lines += 1;
      publishLiveTurnTail(conversationKey, reply(lines));
      await wait(80);
    };
    await stream();
    assert(distance() <= 2, `pinned transcript did not follow the streamed reply (${distance()}px from end)`);

    // A gesture holds tail updates off until it settles (GESTURE_SETTLE_MS).
    const settle = () => wait(260);
    const scrollUpBy = async (px: number, wheel: boolean) => {
      if (wheel) body.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
      body.scrollTop -= px;
      body.dispatchEvent(new Event('scroll', { bubbles: true }));
    };

    // A small wheel step inside the follow threshold: streaming must not cancel
    // it mid-gesture, but once it settles the reader is still following.
    await scrollUpBy(30, true);
    const wheelTop = body.scrollTop;
    await stream();
    assert(Math.abs(body.scrollTop - wheelTop) <= 1, `streaming cancelled a wheel step in progress (${wheelTop} -> ${body.scrollTop})`);
    await settle();
    await stream();
    assert(distance() <= 2, `a scroll inside the follow threshold released the tail (${distance()}px from end)`);

    // Past the threshold the reader leaves the tail.
    await scrollUpBy(150, true);
    await settle();
    const leftTop = body.scrollTop;
    await stream();
    await stream();
    assert(Math.abs(body.scrollTop - leftTop) <= 1, `wheel up past the threshold was undone by streaming (${leftTop} -> ${body.scrollTop})`);

    // Trackpad momentum can briefly move down while the reader is still away
    // from the tail. That must not opt back into following the next token.
    body.scrollTop = body.scrollHeight - body.clientHeight - 150;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    body.scrollTop += 5;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    await settle();
    const bounceTop = body.scrollTop;
    await stream();
    assert(Math.abs(body.scrollTop - bounceTop) <= 1, `small downward bounce re-pinned streaming (${bounceTop} -> ${body.scrollTop})`);

    // Resume following at the end.
    body.scrollTop = body.scrollHeight;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    await stream();
    assert(distance() <= 2, `returning to the end did not resume following (${distance()}px from end)`);

    // Scrollbar drag: no wheel event, only an upward scroll past the threshold.
    await scrollUpBy(150, false);
    const dragTop = body.scrollTop;
    await stream();
    assert(Math.abs(body.scrollTop - dragTop) <= 1, `upward scroll was undone by streaming (${dragTop} -> ${body.scrollTop})`);

    // A touch gesture starts before its first scroll event. Streaming in that
    // interval must not snap the reader back.
    body.scrollTop = body.scrollHeight;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    await stream();
    body.dispatchEvent(new Event('touchstart', { bubbles: true }));
    const touchTop = body.scrollTop;
    await stream();
    assert(Math.abs(body.scrollTop - touchTop) <= 1, `touch start was undone before its first scroll (${touchTop} -> ${body.scrollTop})`);
    assertions.push('scrolls inside the follow threshold keep following once settled; wheel and scrollbar scrolls past it release the tail; streaming never cancels a gesture in progress; small downward momentum does not re-pin; reaching the end resumes following');
  } finally {
    root.unmount();
    host.remove();
    style.remove();
    clearLiveTurnTail(conversationKey);
  }
  } finally {
    restoreAnimationFrame();
  }
}
