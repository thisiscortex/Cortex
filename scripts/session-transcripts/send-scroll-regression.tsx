import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatShell } from '@/components/chat/ChatShell';
import type { ChatMessage } from '@/lib/types';
import { clearLiveTurnTail } from '@/lib/live-turn-tail';

const wait = (ms = 60) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const HISTORY: ChatMessage[] = Array.from({ length: 18 }, (_, index) => ({
  role: index % 2 === 0 ? 'user' : 'assistant',
  text: `${index % 2 === 0 ? 'question' : 'answer'}-${index} ${'history '.repeat(18)}`,
}));

/** Sending must wait for the optimistic row before returning a reader to the live tail. */
export async function verifySendScrollFollow(assertions: string[]): Promise<void> {
  clearLiveTurnTail('send-scroll-fixture');
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:220px;overflow-y:auto}.msg{min-height:44px}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let body: HTMLElement | null = null;
  let scrollTopAtSendEntry: number | null = null;

  function Fixture() {
    const [messages, setMessages] = useState<ChatMessage[]>(HISTORY);
    const [responding, setResponding] = useState(false);
    const send = useCallback(async (text: string) => {
      scrollTopAtSendEntry = body?.scrollTop ?? null;
      // Upload/context preparation can leave the cleared composer on screen for
      // a frame before the optimistic row exists.
      await wait(80);
      const optimistic: ChatMessage = { role: 'user', text };
      setMessages((current) => [...current, optimistic]);
      await wait(120);
      setMessages((current) => current.map((message) => message === optimistic
        ? { ...message, timestamp: '2026-11-10T08:33:03.000Z' }
        : message));
      setResponding(true);
    }, []);
    return (
      <ChatShell
        title="Send scroll fixture"
        meta="/renderer-fixture"
        source="local"
        provider="codex"
        messages={messages}
        loading={false}
        error={null}
        conversationKey="send-scroll-fixture"
        responding={responding}
        onSendMessage={send}
      />
    );
  }

  try {
    root.render(<Fixture />);
    await wait(100);
    body = host.querySelector<HTMLElement>('#chat-body');
    const input = host.querySelector<HTMLTextAreaElement>('textarea');
    assert(body && input, 'send scroll fixture did not mount its transcript and composer');
    assert(body.scrollHeight > body.clientHeight + 160, 'send scroll fixture does not overflow enough to expose a stale-tail jump');

    body.scrollTop = body.scrollHeight - body.clientHeight - 160;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    await wait(260);
    const readingTop = body.scrollTop;

    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      input,
      'new optimistic message\nwith a composer-height transition',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));

    await wait(0);
    assert(scrollTopAtSendEntry !== null, 'Enter did not submit the composer draft');
    assert(
      Math.abs(scrollTopAtSendEntry - readingTop) <= 1,
      `send jumped to the stale transcript tail before mounting its user row (${readingTop} -> ${scrollTopAtSendEntry})`,
    );

    // Model the transcript growing when the just-cleared multi-line composer
    // collapses, while the optimistic append is still preparing.
    body.style.height = '260px';
    await wait(30);
    assert(
      Math.abs(body.scrollTop - readingTop) <= 1,
      `composer collapse shifted the reader before the submitted row mounted (${readingTop} -> ${body.scrollTop})`,
    );

    await wait(100);
    const submitted = [...host.querySelectorAll<HTMLElement>('.msg.user')].at(-1);
    assert(submitted, 'submitted user row did not mount');
    assert(submitted.textContent?.includes('new optimistic message'), 'submitted user row has the wrong text');
    const distance = body.scrollHeight - body.scrollTop - body.clientHeight;
    assert(distance <= 2, `submitted row did not become the live tail (${distance}px from end)`);

    // The observed failure happened after the arrival animation/assistant wait state,
    // not during the optimistic append itself. Keep the viewport pinned past it.
    await wait(420);
    const settledDistance = body.scrollHeight - body.scrollTop - body.clientHeight;
    assert(settledDistance <= 2, `post-send layout re-anchored above the submitted row (${settledDistance}px from end)`);
    const reconciled = [...host.querySelectorAll<HTMLElement>('.msg.user')].at(-1);
    assert(reconciled, 'reconciled user row disappeared after post-send layout settled');
    assert(reconciled.getBoundingClientRect().bottom > body.getBoundingClientRect().top, 'submitted row left the viewport after post-send layout settled');
    assertions.push('Enter preserves the viewport through composer collapse, waits for the optimistic user row, then stays pinned through the post-send wait state');
  } finally {
    root.unmount();
    clearLiveTurnTail('send-scroll-fixture');
    host.remove();
    style.remove();
  }
}
