import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChatShell } from '@/components/chat/ChatShell';
import { SessionSideChatPanel } from '@/components/session-side-chat/SessionSideChatPanel';
import { useAppStore } from '@/lib/stores/app-store';
import type { ChatMessage } from '@/lib/types';

const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function type(input: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The right dock as WorkspaceSplitPane shows it: the panel only while the store flag is on. */
function Dock() {
  const open = useAppStore((state) => state.sessionSideChatOpen);
  return open ? <aside id="browser-dock" style={{ width: 320, display: 'flex' }}><SessionSideChatPanel /></aside> : null;
}

/**
 * Selection → "Start a side chat" in a real Electron renderer: the transcript
 * toolbar offers the action only for a forkable session, opens the docked
 * panel with the selection quoted in the side chat's own input, sends through
 * the side chat routes, and never touches the main composer or transcript.
 */
export async function verifySessionSideChatSelection(assertions: string[]) {
  const host = document.createElement('div');
  host.style.cssText = 'display:flex;height:640px';
  document.body.append(host);
  const style = document.createElement('style');
  style.textContent = '#main{width:620px;height:620px} #chat-body{min-height:180px}';
  document.head.append(style);
  const globalStyles = document.createElement('link');
  globalStyles.rel = 'stylesheet';
  globalStyles.href = 'globals.css';
  const originalFetch = window.fetch;
  const requests: { url: string; method: string; body: Record<string, unknown> }[] = [];
  window.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (url.includes('/side-chat')) requests.push({ url, method, body });
    if (url.endsWith('/side-chat') && method === 'POST') return Response.json({ sideChatId: 'side-1' });
    if (url.endsWith('/side-chat/message')) {
      const lines = [
        { type: 'tool_use', tool: 'Read', detail: 'notes.md' },
        { type: 'delta', text: 'It means ' },
        { type: 'delta', text: 'pick those words.' },
        { type: 'assistant', text: 'It means pick those words.' },
        { type: 'turn_end' },
      ].map((event) => `${JSON.stringify(event)}\n`).join('');
      return new Response(lines, { headers: { 'Content-Type': 'application/x-ndjson' } });
    }
    return Response.json({});
  };

  let responding = false;
  let inherited = 0;
  const mainSends: string[] = [];
  const messages: ChatMessage[] = [
    { role: 'user', text: 'Original question', timestamp: '2026-10-21T00:00:00Z' },
    { role: 'assistant', text: 'Select these exact words and discuss them.', timestamp: '2026-10-21T00:00:01Z' },
  ];
  const root = createRoot(host);
  const render = () => root.render(
    <>
      <div id="main">
        <ChatShell
          title="Side chat fixture"
          meta="/fixture"
          source="local"
          provider="claude"
          messages={[...messages]}
          conversationKey="side-chat-fixture"
          loading={false}
          error={null}
          readOnlyMessageCount={inherited}
          responding={responding}
          steeringEnabled={false}
          steeringState="idle"
          composerInitialText="Main composer draft"
          onSendMessage={async (text) => { mainSends.push(text); }}
        />
      </div>
      <Dock />
    </>,
  );
  const toolbarButton = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[role="toolbar"][data-selection-ui] button')]
      .find((node) => node.textContent === label);
  const select = async (index = 1) => {
    document.activeElement instanceof HTMLElement && document.activeElement.blur();
    host.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
    const row = host.querySelector<HTMLElement>(`[data-message-index="${index}"] .bubble`);
    check(row, `missing row ${index}`);
    // Select the message's words, as a mouse drag would, not the row's chrome.
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let textNode: Node | null = null;
    while (walker.nextNode()) {
      if (walker.currentNode.textContent?.includes('Select these exact words')) { textNode = walker.currentNode; break; }
    }
    const range = document.createRange();
    range.selectNodeContents(textNode ?? row);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await wait();
  };
  const panel = () => host.querySelector<HTMLElement>('section[aria-label="Side chat"]');
  const sideInput = () => panel()?.querySelector<HTMLTextAreaElement>('textarea') ?? null;
  const mainInput = () => host.querySelector<HTMLTextAreaElement>('#chat-input textarea')!;
  const store = useAppStore.getState();

  try {
    await new Promise<void>((resolve, reject) => {
      globalStyles.onload = () => resolve();
      globalStyles.onerror = () => reject(new Error('Could not load production styles'));
      document.head.append(globalStyles);
    });
    store.closeSessionSideChat();
    store.setSessionSideChatTarget(null);
    render();
    await wait(200);

    // No forkable session published: only Reply.
    await select();
    check(toolbarButton('Reply'), 'selection did not offer Reply');
    check(!toolbarButton('Start a side chat'), 'side chat offered without a forkable session');

    store.setSessionSideChatTarget({ provider: 'claude', slug: 'fixture-slug', sessionId: 'fixture-session', model: 'haiku', effort: 'low' });
    await wait();
    await select();
    const start = toolbarButton('Start a side chat');
    check(start && toolbarButton('Reply'), 'selection did not offer Start a side chat beside Reply');
    const order = [...host.querySelectorAll('[role="toolbar"][data-selection-ui] button')].map((node) => node.textContent);
    check(order[0] === 'Start a side chat', `toolbar order was ${order.join(' | ')}`);
    start!.click();
    await wait(250);

    check(useAppStore.getState().sessionSideChatOpen, 'Start a side chat did not open the panel');
    check(panel(), 'side chat panel did not render');
    check(!toolbarButton('Start a side chat'), 'toolbar stayed open after starting a side chat');
    check(document.getSelection()?.isCollapsed !== false, 'transcript selection was not cleared');
    const starts = requests.filter((request) => request.url.endsWith('/side-chat') && request.method === 'POST');
    check(starts.length === 1 && starts[0].body.provider === 'claude' && starts[0].body.model === 'haiku' && starts[0].body.effort === 'low',
      `side chat start request wrong: ${JSON.stringify(starts)}`);
    check(starts[0].url.includes('/api/session/fixture-slug/fixture-session/side-chat'), `start URL wrong: ${starts[0].url}`);
    check(sideInput()?.value === '> Select these exact words and discuss them.\n\n', `quote not prefilled: ${JSON.stringify(sideInput()?.value)}`);
    check(document.activeElement === sideInput(), 'side chat input did not take focus');

    type(sideInput()!, `${sideInput()!.value}What does this mean?`);
    await wait();
    sideInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait(300);
    const sent = requests.find((request) => request.url.endsWith('/side-chat/message'));
    check(sent?.body.sideChatId === 'side-1' && sent.body.text === '> Select these exact words and discuss them.\n\nWhat does this mean?',
      `side chat message body wrong: ${JSON.stringify(sent?.body)}`);
    const panelText = panel()!.textContent || '';
    check(panelText.includes('It means pick those words.'), 'side chat reply did not render');
    check(panelText.includes('Read notes.md'), 'tool chip did not render');
    check(sideInput()!.value === '', 'side chat input not cleared after send');
    check(mainSends.length === 0, 'side chat sent through the main chat');
    check(mainInput().value === 'Main composer draft', 'side chat changed the main composer draft');
    check(!host.querySelector('#chat-body')!.textContent!.includes('It means pick those words'), 'side chat text leaked into the main transcript');

    // A running main turn: Reply may be unavailable, the side chat still is.
    responding = true;
    render();
    await wait(150);
    await select();
    check(toolbarButton('Start a side chat'), 'side chat not offered while the main turn runs');
    toolbarButton('Start a side chat')!.click();
    await wait(150);
    check(sideInput()?.value.startsWith('> Select these exact words'), `second quote not prefilled while the main turn runs: ${JSON.stringify(sideInput()?.value)} open=${useAppStore.getState().sessionSideChatOpen} prefill=${JSON.stringify(useAppStore.getState().sessionSideChatPrefill)}`);
    type(sideInput()!, '');
    responding = false;

    // Inherited (read-only) rows offer nothing.
    inherited = 2;
    render();
    await wait(150);
    await select();
    check(!toolbarButton('Start a side chat') && !toolbarButton('Reply'), 'inherited rows offered selection actions');
    inherited = 0;
    render();
    await wait(150);

    // Light/dark and font scale: the panel stays inside its dock.
    for (const light of [false, true]) {
      for (const scale of [1, 1.3]) {
        document.documentElement.classList.toggle('theme-light', light);
        document.documentElement.style.setProperty('--font-scale', String(scale));
        await wait();
        const dock = host.querySelector('#browser-dock')!.getBoundingClientRect();
        const box = panel()!.getBoundingClientRect();
        const close = panel()!.querySelector('button[aria-label="Close side chat"]')!.getBoundingClientRect();
        check(box.left >= dock.left - 1 && box.right <= dock.right + 1, `panel overflowed its dock: ${light}/${scale}`);
        check(close.right <= dock.right + 1 && close.width > 0, `close button clipped: ${light}/${scale}`);
      }
    }

    assertions.push(
      'selection Start a side chat: offered only for a forkable session and beside Reply, opens the docked panel with the quote in its own input, starts/sends through the side chat routes, leaves the main composer and transcript untouched, works during a main turn, refuses inherited rows, stays inside the dock across themes/font scales',
    );
  } finally {
    root.unmount();
    useAppStore.getState().closeSessionSideChat();
    useAppStore.getState().setSessionSideChatTarget(null);
    window.fetch = originalFetch;
    document.getSelection()?.removeAllRanges();
    document.documentElement.classList.remove('theme-light');
    document.documentElement.style.removeProperty('--font-scale');
    host.remove();
    style.remove();
    globalStyles.remove();
  }
}
