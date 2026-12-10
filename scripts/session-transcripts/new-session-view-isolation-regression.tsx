import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatShell } from '@/components/chat/ChatShell';
import {
  adoptConversationView,
  initialConversationView,
  replaceConversationView,
  updateOwnedConversationView,
  type ConversationViewOwner,
  type OwnedConversationView,
} from '@/components/session-workspace/conversationViewOwner';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import type { ChatMessage } from '@/lib/types';
import { installDeterministicAnimationFrame } from './deterministic-animation-frame';

interface FixtureChat {
  title: string;
  messages: ChatMessage[];
}

const wait = (milliseconds = 0) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export async function verifyNewSessionViewIsolation(assertions: string[]): Promise<void> {
  const restoreAnimationFrame = installDeterministicAnimationFrame();
  try {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const initial = initialConversationView<FixtureChat>({ title: 'Empty', messages: [] });
  const sessionA = replaceConversationView(initial, 'session-a', {
    title: 'Session A',
    messages: [{ role: 'assistant', text: 'OLD_A_BASE' }],
  });
  let currentView: OwnedConversationView<FixtureChat> = sessionA;
  let draftOwner: ConversationViewOwner | null = null;
  const committedText: string[] = [];

  function Fixture() {
    const [view, setView] = useState(currentView);
    const viewRef = useRef(view);
    viewRef.current = view;
    currentView = view;
    const install = (next: OwnedConversationView<FixtureChat>) => {
      viewRef.current = next;
      currentView = next;
      setView(next);
    };
    return (
      <div>
        <div data-testid="view-owner">{view.owner.key}:{view.owner.epoch}</div>
        <h1>{view.value.title}</h1>
        <button data-testid="new" onClick={() => {
          clearLiveTurnTail(viewRef.current.owner.key);
          const next = replaceConversationView(viewRef.current, 'draft:codex:fixture', {
            title: 'New Codex CLI session',
            messages: [],
          });
          draftOwner = next.owner;
          install(next);
        }}>New</button>
        <button data-testid="send" onClick={() => {
          if (!draftOwner) return;
          install(updateOwnedConversationView(viewRef.current, draftOwner, (chat) => ({
            ...chat,
            messages: [{ role: 'user', text: 'NEW_DRAFT_SENTINEL' }],
          })));
        }}>Send</button>
        <button data-testid="late-a" onClick={() => {
          install(updateOwnedConversationView(viewRef.current, sessionA.owner, (chat) => ({
            ...chat,
            messages: [...chat.messages, { role: 'assistant', text: 'OLD_A_LATE' }],
          })));
        }}>Late A</button>
        <button data-testid="adopt" onClick={() => {
          if (!draftOwner) return;
          const adopted = adoptConversationView(viewRef.current, draftOwner, 'codex:local:fixture:new', {
            title: 'Canonical new session',
            messages: [
              { role: 'user', text: 'NEW_DRAFT_SENTINEL' },
              { role: 'assistant', text: 'NEW_REPLY_SENTINEL' },
            ],
          });
          if (adopted) install(adopted);
        }}>Adopt</button>
        <ChatShell
          title={view.value.title}
          meta="/new-session-isolation-fixture"
          messages={view.value.messages}
          loading={false}
          error={null}
          welcome={view.owner.key?.startsWith('draft:') === true}
          source="local"
          provider="codex"
          conversationKey={view.owner.key}
          conversationEpoch={view.owner.epoch}
          inputGate={<div />}
          keepTurnsExpanded
        />
      </div>
    );
  }

  const observer = new MutationObserver(() => committedText.push(host.textContent || ''));
  try {
    publishLiveTurnTail('session-a', [{ role: 'assistant' as const, text: 'OLD_A_TAIL' }]);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    root.render(<Fixture />);
    await wait(60);
    check(host.textContent?.includes('OLD_A_BASE'), 'fixture did not mount old base history');
    check(host.textContent?.includes('OLD_A_TAIL'), 'fixture did not mount old live tail');

    observer.observe(host, { childList: true, subtree: true, characterData: true });
    host.querySelector<HTMLButtonElement>('[data-testid="new"]')!.click();
    await Promise.resolve();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await wait(40);
    check(host.textContent?.includes('New Codex CLI session'), 'fresh draft title did not commit');
    check(!host.textContent?.includes('OLD_A_'), 'old history or live tail survived fresh draft navigation');
    check(!committedText.some((text) => text.includes('New Codex CLI session') && text.includes('OLD_A_')),
      'a React commit mixed the fresh draft with old transcript content');
    publishLiveTurnTail('session-a', [{ role: 'assistant' as const, text: 'OLD_A_LATE_TAIL' }]);
    host.querySelector<HTMLButtonElement>('[data-testid="late-a"]')!.click();
    await wait(40);
    check(!host.textContent?.includes('OLD_A_'), 'a late old-owner writer contaminated the draft');

    const send = host.querySelector<HTMLButtonElement>('[data-testid="send"]')!;
    send.click();
    await wait(40);
    check((host.textContent?.match(/NEW_DRAFT_SENTINEL/g) || []).length === 1,
      'draft optimistic prompt was not rendered exactly once');

    const draftEpoch = draftOwner!.epoch;
    host.querySelector<HTMLButtonElement>('[data-testid="adopt"]')!.click();
    await wait(40);
    check(currentView.owner.key === 'codex:local:fixture:new' && currentView.owner.epoch === draftEpoch,
      'canonical adoption did not preserve the draft owner epoch');
    check((host.textContent?.match(/NEW_DRAFT_SENTINEL/g) || []).length === 1
      && host.textContent?.includes('NEW_REPLY_SENTINEL'), 'canonical adoption duplicated or lost draft rows');
    check(!host.textContent?.includes('OLD_A_'), 'canonical adoption retained old session history');

    const reopened = replaceConversationView(currentView, 'session-a', sessionA.value);
    currentView = reopened;
    check(updateOwnedConversationView(reopened, sessionA.owner, (chat) => ({
      ...chat,
      messages: [{ role: 'assistant' as const, text: 'OLD_A_EPOCH_ONE' }],
    })) === reopened, 'A(epoch1) callback was accepted after A reopened at a new epoch');

    assertions.push('new-session owner transition atomically isolates base history and live tail, rejects stale generations, and preserves only draft rows through canonical adoption');
  } finally {
    observer.disconnect();
    clearLiveTurnTail('session-a');
    clearLiveTurnTail('draft:codex:fixture');
    clearLiveTurnTail('codex:local:fixture:new');
    root.unmount();
    host.remove();
  }
  } finally {
    restoreAnimationFrame();
  }
}
