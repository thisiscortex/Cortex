import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChatShell } from '@/components/chat/ChatShell';
import type { ChatMessage } from '@/lib/types';
import { readTranscriptSelection } from '@/components/chat/selection/transcriptRange';
import { parseReplyPrefix } from '@/lib/selection-reply-format';

const wait = (ms = 75) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function type(input: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function key(input: HTMLElement, value: string, extra: KeyboardEventInit = {}) {
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...extra }),
  );
}
export async function verifySelectionReply(assertions: string[]) {
  const host = document.createElement('div');
  document.body.append(host);
  const style = document.createElement('style');
  style.textContent = '#main{width:700px;height:600px} #chat-body{min-height:180px}';
  document.head.append(style);
  let root = createRoot(host);
  const globalStyles = document.createElement('link');
  globalStyles.rel = 'stylesheet';
  globalStyles.href = 'globals.css';
  const originalFetch = window.fetch;
  window.fetch = async () => Response.json({});
  let session = 'selection-reply-a',
    fail = false,
    active = false,
    localRefused = false,
    inherited = 0;
  let delaySend = false,
    finishSend: (() => void) | null = null;
  let refill = 'Keep the composer draft';
  const sent: { mode: string; text: string }[] = [];
  const messages: ChatMessage[] = [
    { role: 'user', text: 'Original question', timestamp: '2026-10-20T00:00:00Z' },
    {
      role: 'assistant',
      text: 'Select these exact words and discuss them.',
      timestamp: '2026-10-20T00:00:01Z',
    },
    { role: 'user', text: 'Follow up', timestamp: '2026-10-20T00:00:02Z' },
    {
      role: 'assistant',
      text: 'Another answer with some different words.',
      timestamp: '2026-10-20T00:00:03Z',
    },
  ];
  const render = () =>
    root.render(
      <ChatShell
        title="Reply fixture"
        meta="/fixture"
        source="local"
        provider={localRefused ? 'local' : 'codex'}
        messages={[...messages]}
        conversationKey={session}
        loading={false}
        error={null}
        readOnlyMessageCount={inherited}
        responding={active}
        steeringEnabled={active && !localRefused}
        steeringState="idle"
        composerInitialText={refill}
        onSendMessage={async (text) => {
          if (delaySend)
            await new Promise<void>((resolve) => {
              finishSend = resolve;
            });
          if (fail) throw new Error('Fixture rejected send');
          sent.push({ mode: 'send', text });
        }}
        onSteerMessage={async (text) => {
          if (fail) throw new Error('Fixture rejected steer');
          sent.push({ mode: 'steer', text });
        }}
      />,
    );
  const replyInput = () => host.querySelector<HTMLTextAreaElement>('[data-selection-ui] textarea');
  const composerInput = () => host.querySelector<HTMLTextAreaElement>('#chat-input textarea')!;
  const button = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[data-selection-ui] button')].find(
      (node) => node.textContent === label,
    )!;
  const select = async (index = 1) => {
    document.activeElement instanceof HTMLElement && document.activeElement.blur();
    const row = host.querySelector<HTMLElement>(`[data-message-index="${index}"] .bubble`)!;
    check(row, `missing row ${index}`);
    const range = document.createRange();
    range.selectNodeContents(row);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await wait();
  };
  const open = async () => {
    await select();
    check(button('Reply'), 'selection did not offer Reply');
    button('Reply').click();
    await wait();
    check(replyInput(), 'Reply box did not open');
    check(document.activeElement === replyInput(), 'Reply box did not focus its input');
  };
  try {
    await new Promise<void>((resolve, reject) => {
      globalStyles.onload = () => resolve();
      globalStyles.onerror = () => reject(new Error('Could not load production styles'));
      document.head.append(globalStyles);
    });
    render();
    await wait(180);
    for (const pointerType of ['touch', 'pen']) {
      host.dispatchEvent(new PointerEvent('pointerdown', { pointerType, bubbles: true }));
      await select();
      check(!button('Reply'), `${pointerType} selection offered Reply`);
    }
    host.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
    await select();
    const first = host.querySelector('[data-message-index="0"] .bubble')!;
    const second = host.querySelector('[data-message-index="1"] .bubble')!;
    const cross = document.createRange();
    cross.setStart(first, 0);
    cross.setEnd(second, second.childNodes.length);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(cross);
    check(
      !readTranscriptSelection(host.querySelector('#chat-body')!, document.getSelection(), 0),
      'cross-row selection accepted',
    );
    await open();
    type(replyInput()!, 'Explain the selected text');
    await wait();
    key(replyInput()!, 'Enter');
    await wait(160);
    check(
      sent.length === 1 &&
        sent[0].mode === 'send' &&
        parseReplyPrefix(sent[0].text).replies[0]?.comment === 'Explain the selected text',
      'idle Reply did not use send',
    );
    check(composerInput().value === 'Keep the composer draft', 'direct Reply erased composer text');
    check(!replyInput(), 'successful Reply did not close');

    await open();
    type(replyInput()!, 'Retain across navigation');
    await wait();
    messages.unshift(
      { role: 'user', text: 'Older question', timestamp: '2026-10-19T00:00:00Z' },
      { role: 'assistant', text: 'Older answer', timestamp: '2026-10-19T00:00:01Z' },
    );
    render();
    await wait();
    check(replyInput()?.value === 'Retain across navigation', 'history prepend lost draft');
    const retainedAnchor = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights
      .get('cortex-reply-selection')
      ?.values()
      .next().value;
    check(
      retainedAnchor?.toString().includes('Select these exact words'),
      'history prepend anchored to a different row',
    );
    messages.splice(0, 2);
    render();
    await wait();
    const navigate = document.createElement('button');
    document.body.append(navigate);
    navigate.onclick = () => {
      session = 'selection-reply-b';
      render();
    };
    navigate.click();
    await wait();
    navigate.remove();
    check(!replyInput(), 'draft leaked into another session');
    session = 'selection-reply-a';
    render();
    await wait();
    check(replyInput()?.value === 'Retain across navigation', 'session switch lost draft');
    root.unmount();
    const remount = createRoot(host);
    root = remount;
    // Reuse the same host with a fresh component tree to qualify module-memory restoration.
    remount.render(
      <ChatShell
        title="Reply fixture"
        meta="/fixture"
        source="local"
        provider="codex"
        messages={messages}
        conversationKey={session}
        loading={false}
        error={null}
        onSendMessage={async () => {}}
      />,
    );
    await wait(150);
    check(replyInput()?.value === 'Retain across navigation', 'remount lost draft');
    key(replyInput()!, 'Escape');
    await wait();
    remount.unmount();
    // A second fixture root handles the remaining sender/steering cases.
    root = createRoot(host);
    render();
    await wait(150);
    fail = true;
    await open();
    type(replyInput()!, 'Retry this comment');
    await wait();
    key(replyInput()!, 'Enter');
    await wait(160);
    check(
      replyInput()?.value === 'Retry this comment' &&
        host.querySelector('[role="alert"]')?.textContent?.includes('Fixture rejected'),
      'send failure lost draft/error',
    );
    fail = false;
    key(replyInput()!, 'Escape');
    await wait();

    delaySend = true;
    await open();
    type(replyInput()!, 'Pending owner A');
    await wait();
    key(replyInput()!, 'Enter');
    await wait();
    active = true;
    render();
    await wait();
    check(
      !host.querySelector<HTMLButtonElement>('.composer-send')!.disabled,
      'pending ordinary Reply blocked later composer steering',
    );
    root.unmount();
    root = createRoot(host);
    render();
    await wait(150);
    check(
      replyInput()?.value === 'Pending owner A' && replyInput()?.disabled,
      'remount lost pending Reply ownership',
    );
    active = false;
    session = 'selection-reply-b';
    render();
    await wait();
    await open();
    type(replyInput()!, 'Owner B stays here');
    await wait();
    check(finishSend, 'pending reply fixture did not start');
    (finishSend as () => void)();
    delaySend = false;
    await wait(150);
    check(replyInput()?.value === 'Owner B stays here', 'late completion from A erased B');
    key(replyInput()!, 'Escape');
    await wait();
    session = 'selection-reply-a';
    render();
    await wait();
    check(!replyInput(), 'completed Reply reappeared after remount/navigation');

    active = true;
    render();
    await wait();
    await open();
    type(replyInput()!, 'Steer this response');
    await wait();
    key(replyInput()!, 'Enter');
    await wait(160);
    check(sent.at(-1)?.mode === 'steer', 'active Reply bypassed steering');
    localRefused = true;
    render();
    await wait();
    await select();
    check(!button('Reply'), 'unsupported active Local LLM offered Reply');
    active = false;
    localRefused = false;
    render();
    await wait();
    await open();
    type(replyInput()!, 'Stage this reply');
    await wait();
    key(replyInput()!, 'Enter', { metaKey: true });
    await wait();
    check(
      !replyInput() && host.querySelector('[aria-label="Staged replies"]'),
      'Add to prompt did not stage a chip',
    );
    check(composerInput().value === 'Keep the composer draft', 'staging erased composer text');
    await open();
    type(replyInput()!, 'Second staged reply');
    await wait();
    key(replyInput()!, 'Enter', { metaKey: true });
    await wait();
    const staged = host.querySelector('[aria-label="Staged replies"]')!;
    check(staged.querySelectorAll('button').length === 2, 'multiple replies were not staged');
    staged.querySelectorAll<HTMLButtonElement>('button')[1].click();
    await wait();
    check(staged.querySelectorAll('button').length === 1, 'individual staged reply removal failed');
    fail = true;
    host.querySelector<HTMLButtonElement>('.composer-send')!.click();
    await wait(150);
    check(
      host
        .querySelector('[aria-label="Staged replies"]')
        ?.textContent?.includes('Stage this reply') &&
        composerInput().value === 'Keep the composer draft',
      'failed batch lost staged reply or composer draft',
    );
    fail = false;
    host.querySelector<HTMLButtonElement>('.composer-send')!.click();
    await wait(150);
    check(
      parseReplyPrefix(sent.at(-1)!.text).replies[0]?.comment === 'Stage this reply' &&
        parseReplyPrefix(sent.at(-1)!.text).rest === 'Keep the composer draft',
      'composer did not batch staged reply with its draft',
    );

    inherited = 2;
    render();
    await wait();
    await select();
    check(!button('Reply'), 'inherited rows offered Reply');
    inherited = 0;
    render();
    await wait();
    for (const light of [false, true])
      for (const scale of [1, 1.3]) {
        document.documentElement.classList.toggle('theme-light', light);
        document.documentElement.style.setProperty('--font-scale', String(scale));
        style.textContent = '#main{width:360px;height:600px} #chat-body{min-height:180px}';
        await open();
        type(replyInput()!, 'A reply at narrow width');
        await wait();
        const box = replyInput()!.closest('[data-selection-ui]')!.getBoundingClientRect();
        const stage = host.querySelector('.chat-stage')!.getBoundingClientRect();
        check(
          box.left >= stage.left - 1 && box.right <= stage.right + 1,
          `reply box overflow: ${light}/${scale}`,
        );
        messages[3] = { ...messages[3], text: messages[3].text + '\nStreaming update' };
        render();
        await wait();
        const highlight = (
          CSS as unknown as { highlights: Map<string, Set<Range>> }
        ).highlights.get('cortex-reply-selection');
        const anchor = highlight?.values().next().value;
        check(
          replyInput()?.value === 'A reply at narrow width' &&
            anchor?.startContainer.isConnected &&
            anchor.toString().includes('Select these exact words'),
          'streaming lost the draft or its anchored words',
        );
        key(replyInput()!, 'Escape');
        await wait();
      }
    refill = sent[0].text;
    render();
    await wait();
    check(
      composerInput().value === '' &&
        host
          .querySelector('[aria-label="Staged replies"]')
          ?.textContent?.includes('Explain the selected text'),
      'rewind refill exposed raw markers instead of restoring a reply chip',
    );
    host.querySelector<HTMLButtonElement>('.composer-send')!.click();
    await wait(150);
    check(
      parseReplyPrefix(sent.at(-1)!.text).replies[0]?.comment === 'Explain the selected text',
      'rewound quote/comment did not survive resubmission',
    );
    const wire = sent[0].text;
    messages.push({ role: 'user', text: wire });
    render();
    await wait();
    check(
      !host.querySelector('#chat-body')!.textContent!.includes('<!-- reply -->') &&
        host.querySelector('blockquote'),
      'history reload leaked marker instead of quote chip',
    );
    assertions.push(
      'selection Reply: cross-row/inherited rejection, idle send, steering/refusal, unchanged composer draft, failure retry, session/remount persistence, staged batches, streaming anchor and narrow theme/font layouts',
    );
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    document.getSelection()?.removeAllRanges();
    document.documentElement.classList.remove('theme-light');
    document.documentElement.style.removeProperty('--font-scale');
    host.remove();
    style.remove();
    globalStyles.remove();
  }
}
