import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { ChatBody } from '@/components/chat/ChatBody';
import { ActiveTurnTail } from '@/components/chat/ActiveTurnTail';
import { PerspectiveController } from '@/components/perspectives/PerspectiveController';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import type { ChatMessage } from '@/lib/types';
import type { BrainHistoryEvent } from '@/lib/perspectives/history';
import en from '@/messages/en.json';
const wait = (ms = 90) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
export async function verifyBrainHistory(assertions: string[]) {
  const originalFetch = window.fetch;
  const originalClass = document.documentElement.className;
  const host = document.createElement('div'); host.style.cssText = 'width:760px;max-width:100%;padding:16px'; document.body.append(host);
  const root = createRoot(host);
  const key = 'codex:brain-history-mounted';
  const events: BrainHistoryEvent[] = [1, 2, 3].map(sequence => ({ schemaVersion: 1, sequence, eventId: `brain-${sequence}`, selectedAt: 300 + sequence,
    ref: sequence === 3 ? null : { id: 'fixture-brain', revision: 1 }, displayName: sequence === 3 ? 'Normal' : `Historical Brain ${sequence}`, source: 'selection', avatarFile: 'missing.png' }));
  let reads = 0;
  let releaseSlow: (() => void) | null = null;
  window.fetch = async input => {
    const url = String(input);
    if (url.includes('historyLimit=')) { reads++;
      if (url.includes('/slow/')) await new Promise<void>(resolve => { releaseSlow = resolve; });
      if (url.includes('/empty/')) return Response.json({ history: { events: [], nextCursor: null, hasMore: false, revision: '0' } });
      return Response.json({ history: { events, nextCursor: null, hasMore: false, revision: '3' } }); }
    if (url.includes('/preferences')) return Response.json({ initialized: true, pinnedIds: [], view: 'list' });
    return Response.json({ perspectives: [], perspective: null, timeline: [] });
  };
  const initial: ChatMessage[] = [{ role: 'user', text: 'FIRST_USER', timestamp: 100 }, { role: 'assistant', text: 'ACTIVE_WORK', timestamp: 200 }];
  const next: ChatMessage[] = [{ role: 'user', text: 'NEXT_USER', timestamp: 600 }, { role: 'assistant', text: 'NEXT_ANSWER', timestamp: 700 }];
  const render = (messages: ChatMessage[], sessionId = 'fixture') => root.render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <PerspectiveController target={{ provider: 'codex', slug: 'fixture', sessionId }} messages={messages} conversationKey={key} historyEnabled busy={false}>
      <ChatBody messages={messages} loading={false} error={null} source="local" brand="codex" brainHistorySection="history" />
      <ActiveTurnTail conversationKey={key} source="local" brand="codex" baseUserCount={1} onTailUpdate={() => {}} />
    </PerspectiveController>
  </NextIntlClientProvider>);
  const ids = () => [...host.querySelectorAll<HTMLElement>('[data-brain-event-id]')].map(el => el.dataset.brainEventId);
  try {
    const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = 'globals.css';
    await new Promise<void>((resolve, reject) => { sheet.onload = () => resolve(); sheet.onerror = () => reject(new Error('Missing chat styles')); document.head.append(sheet); });
    render([]); await wait();
    check(ids().join() === 'brain-1,brain-2,brain-3', 'Empty chat lost repeated Brain switches');
    render(initial); publishLiveTurnTail(key, [{ role: 'assistant', text: 'LIVE_FINAL', timestamp: 500 }]); await wait();
    check(ids().length === 3 && new Set(ids()).size === 3, 'History/tail duplicated a Brain change');
    const tail = host.querySelector('.active-turn-tail');
    check(tail?.querySelectorAll('[data-brain-event-id]').length === 3, 'Pending events must follow active tail');
    check(tail.textContent!.indexOf('LIVE_FINAL') < tail.textContent!.indexOf('Changed to'), 'Divider split active assistant work');
    publishLiveTurnTail(key, [{ role: 'assistant', text: 'LIVE_FINAL', timestamp: 500 }, ...next]); await wait();
    check(ids().length === 3, 'New live user turn duplicated events');
    check(host.textContent!.indexOf('Changed to') < host.textContent!.indexOf('NEXT_USER'), 'Divider belongs before next user');
    render([...initial, { role: 'assistant', text: 'LIVE_FINAL', timestamp: 500 }, ...next]); clearLiveTurnTail(key); await wait();
    check(ids().length === 3 && !host.querySelector('.active-turn-tail'), 'Tail reconciliation lost or duplicated events');
    for (const theme of ['dark', 'light']) for (const width of [360, 760]) {
      document.documentElement.className = theme === 'light' ? 'light' : '';
      host.style.width = `${width}px`;
      await wait();
      const row = host.querySelector<HTMLElement>('[data-brain-event-id]')!;
      check(row.getBoundingClientRect().width <= host.getBoundingClientRect().width, 'Brain divider overflows narrow layout');
      const avatar = row.children[1] as HTMLElement;
      check(Math.abs(avatar.getBoundingClientRect().width - 24) < 1 && Math.abs(avatar.getBoundingClientRect().height - 24) < 1, 'Brain avatar must reserve 24 px');
      check(row.textContent?.includes('Historical Brain 1'), 'Missing image lost historical name');
    }
    check(reads >= 1, 'Controller did not read authoritative history');
    events.splice(0, events.length, { ...events[0], eventId: 'baseline', source: 'baseline', selectedAt: null });
    render(initial, 'baseline'); await wait();
    const baseline = host.querySelector('[data-brain-event-id="baseline"]');
    check(baseline?.textContent?.includes('Brain at start:') && !baseline.textContent.includes('Applies from'), 'Legacy baseline fabricated a switch time');
    render(initial, 'slow'); await wait();
    render(initial, 'empty'); await wait();
    check(ids().length === 0, 'New session retained previous history');
    (releaseSlow as (() => void) | null)?.(); await wait();
    check(ids().length === 0, 'Late history response crossed session identity');
    assertions.push('Brain history mounts empty, preserves ordered switches and historical names, follows active tail, reconciles without duplicates, and fits light/dark narrow layouts with 24px avatars');
  } finally { root.unmount(); clearLiveTurnTail(key); host.remove(); window.fetch = originalFetch; document.documentElement.className = originalClass; }
}
