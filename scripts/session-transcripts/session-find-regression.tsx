import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatMessage } from '@/lib/types';
import { ChatShell } from '@/components/chat/ChatShell';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import { formatShortcut } from '@/components/usePlatformShortcut';
import { installDeterministicAnimationFrame } from './deterministic-animation-frame';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const highlightSize = (name: string) =>
  ((CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get(name)?.size ?? 0);

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Cmd/Ctrl+F finds in the open session: folded matching, navigation, streaming, and the global shortcut split. */
export async function verifySessionFind(assertions: string[]): Promise<void> {
  const restoreAnimationFrame = installDeterministicAnimationFrame();
  try {
  const conversationKey = 'session-find-fixture';
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:220px;overflow-y:auto}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const messages: ChatMessage[] = Array.from({ length: 40 }, (_, index) => ({
    role: index % 2 ? 'assistant' as const : 'user' as const,
    text: index === 3 ? 'We want to **Trouver** here' : index === 30 ? 'last time: trouver again' : `filler-${index}`,
  }));
  let globalShortcuts = 0;
  const globalListener = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !event.defaultPrevented) globalShortcuts += 1;
  };
  window.addEventListener('keydown', globalListener);
  clearLiveTurnTail(conversationKey);
  try {
    root.render(<ChatShell title="Find fixture" meta="/renderer-fixture" source="local" provider="codex"
      messages={messages} loading={false} error={null} inputGate={<div />} conversationKey={conversationKey} />);
    await wait(120);
    const body = host.querySelector<HTMLElement>('#chat-body');
    assert(body, 'find fixture did not mount');
    assert(!host.querySelector('[role="search"]'), 'find bar must stay hidden until requested');

    const open = press('f', { metaKey: true });
    await wait(60);
    assert(open.defaultPrevented && globalShortcuts === 0, 'Cmd+F reached the global search shortcut');
    const input = host.querySelector<HTMLInputElement>('[role="search"] input');
    assert(input && document.activeElement === input, 'Cmd+F did not open and focus the find bar');

    type(input, 'tim');
    await wait(60);
    const status = () => host.querySelector('[role="search"] [aria-live]')?.textContent ?? '';
    // Like browser find, the first pick is the match nearest the viewport (the tail here).
    assert(status() === '2/2', `folded query should match "Tìm" and "tim" (status ${status()})`);
    assert(highlightSize('cortex-session-find') === 2 && highlightSize('cortex-session-find-active') === 1,
      'matches were not painted with the highlight API');
    const firstTop = body.scrollTop;
    press('Enter', {}, input);
    await wait(60);
    assert(status() === '1/2', `Enter did not wrap to the first match (status ${status()})`);
    assert(body.scrollTop < firstTop, 'advancing did not scroll the next match into view');
    press('Enter', { shiftKey: true }, input);
    await wait(60);
    assert(status() === '2/2', `Shift+Enter did not go back (status ${status()})`);

    publishLiveTurnTail(conversationKey, [{ role: 'assistant', text: 'streamed TIM here' }]);
    await wait(500);
    assert(status().endsWith('/3'), `streamed text was not re-scanned (status ${status()})`);

    type(input, 'zzz-none');
    await wait(60);
    assert(status() === 'No results' && highlightSize('cortex-session-find') === 0, 'a miss left stale matches');

    press('Escape', {}, input);
    await wait(60);
    assert(!host.querySelector('[role="search"]') && highlightSize('cortex-session-find') === 0, 'Escape did not close and clear');

    press('f', { metaKey: true, shiftKey: true });
    assert(Number(globalShortcuts) === 1, 'Cmd+Shift+F must stay with the global search');

    // Header button: toggles the bar and names the OS shortcut in its tooltip.
    assert(formatShortcut('f', { apple: true }) === '⌘F' && formatShortcut('f', { apple: false }) === 'Ctrl+F'
      && formatShortcut('f', { shift: true, apple: false }) === 'Ctrl+Shift+F', 'shortcut labels are not OS-specific');
    const button = host.querySelector<HTMLButtonElement>('#chat-header-actions button[title^="Find in session"]');
    assert(button, 'find-in-session header button did not render');
    const expected = /mac/i.test(navigator.platform) ? '⌘F' : 'Ctrl+F';
    assert(button.title.includes(`(${expected})`), `header tooltip should name ${expected} (got "${button.title}")`);
    button.click();
    await wait(60);
    assert(host.querySelector('[role="search"]') && document.activeElement === host.querySelector('[role="search"] input')
      && button.getAttribute('aria-pressed') === 'true', 'header button did not open and focus the find bar');
    button.click();
    await wait(60);
    assert(!host.querySelector('[role="search"]'), 'header button did not close the find bar');

    // No open conversation ("Pick a session to view") or an empty draft: no button, no shortcut.
    for (const empty of [null, []] as const) {
      root.render(<ChatShell title="Find fixture" meta="/renderer-fixture" source="local" provider="codex"
        messages={empty as ChatMessage[] | null} loading={false} error={null} inputGate={<div />} conversationKey={empty ? 'find-draft' : null} />);
      await wait(80);
      assert(!host.querySelector('#chat-header-actions button[title^="Find in session"]'), `find button shown without an open conversation (${JSON.stringify(empty)})`);
      const ignored = press('f', { metaKey: true });
      await wait(40);
      assert(!ignored.defaultPrevented && !host.querySelector('[role="search"]'), `Cmd+F opened find without an open conversation (${JSON.stringify(empty)})`);
    }
    assertions.push('Cmd/Ctrl+F finds in the open session with folded matching, Enter/Shift+Enter navigation, streamed re-scan and Escape; Cmd/Ctrl+Shift+F stays global; header button toggles it with an OS-specific tooltip; both absent without an open conversation');
  } finally {
    window.removeEventListener('keydown', globalListener);
    root.unmount();
    host.remove();
    style.remove();
    clearLiveTurnTail(conversationKey);
  }
  } finally {
    restoreAnimationFrame();
  }
}
