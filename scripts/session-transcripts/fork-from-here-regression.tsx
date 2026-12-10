import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChatBody } from '@/components/chat/ChatBody';
import { ForkSessionDialog } from '@/components/session-fork/ForkSessionDialog';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { createSessionForkMessageCutoff, type SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';
import type { ChatMessage } from '@/lib/types';

const wait = () => new Promise<void>(resolve => setTimeout(resolve, 35));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export async function verifyForkFromHereUi(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  try {
    const messages: ChatMessage[] = [
      { role: 'user', text: 'first question' }, { role: 'assistant', text: 'first answer' },
      { role: 'user', text: 'later question' }, { role: 'assistant', text: 'later answer' },
    ];
    const selection: { current: SessionForkMessageCutoff | null } = { current: null };
    const render = (inherited = 0, responding = false) => root.render(<ChatBody messages={messages} loading={false} error={null} source="local" brand="codex"
      onExportTurn={() => {}} onForkTurn={cutoff => { selection.current = cutoff; }} readOnlyBeforeMessageIndex={inherited} responding={responding} />);
    render();
    await wait();
    const buttons = host.querySelectorAll<HTMLButtonElement>('[aria-label="Fork from here"]');
    check(buttons.length === 2, 'each completed assistant turn needs one fork icon');
    check(buttons[0].textContent === '' && buttons[0].querySelector('svg') && buttons[0].title === 'Fork from here', 'fork action must be icon-only with its tooltip');
    check(buttons[0].previousElementSibling?.getAttribute('aria-label') === 'Export this turn', 'fork icon must sit beside download');
    buttons[0].click();
    await wait();
    const expected = await createSessionForkMessageCutoff(messages[1]);
    check(selection.current?.messageDigest === expected.messageDigest, 'first-turn icon selected the later turn');
    render(2);
    await wait();
    check(host.querySelectorAll('[aria-label="Fork from here"]').length === 1, 'inherited read-only rows cannot select a child-provider cutoff');
    render(0, true);
    await wait();
    check(host.querySelectorAll('[aria-label="Fork from here"]').length === 1, 'the active assistant tail cannot be forked');

    let requestCutoff: unknown;
    let prepared = false;
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/session-forks') {
        requestCutoff = JSON.parse(String(init?.body)).cutoff;
        return Response.json({ forkId: 'fork_ui_cutoff', cwd: '/fixture', messageCount: 2 });
      }
      if (url.includes('first-send-capability')) return Response.json({ capability: 'fixture-capability' });
      return Response.json({ forkId: 'fork_ui_cutoff', direction: 'backward', start: 0, end: 2, messages: messages.slice(0, 2), nextCursor: null });
    }) as typeof fetch;
    root.render(<NativeViewOcclusionProvider><ForkSessionDialog source={{ provider: 'codex', slug: 'fixture', sessionId: 'fixture', title: 'Parent', cutoff: expected }} onClose={() => {}}
      onPrepared={draft => { check(draft.source.cutoff === undefined, 'selection must not enter relaunch hints'); prepared = true; }} /></NativeViewOcclusionProvider>);
    await wait();
    check(host.textContent?.includes('through the selected turn only'), 'dialog did not disclose the selected boundary');
    const prepare = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Create fork draft');
    check(prepare, 'prepare action missing');
    prepare.click();
    await wait();
    check(prepared && JSON.stringify(requestCutoff) === JSON.stringify(expected), 'dialog dropped the selected cutoff before the server request');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
  }
}
