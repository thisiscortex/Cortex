import React, { useCallback, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkerTranscriptChatBridge } from '../../components/session-workspace/WorkerTranscriptChatBridge';
import { useRunningTurnReattach } from '../../components/session-workspace/hooks/useRunningTurnReattach';
import { workerSessionPageUrl } from '../../components/session-workspace/sessionPageUrls';
import {
  shouldObserveWorkerTranscript,
  type ReattachedTurnView,
} from '../../components/session-workspace/workerTranscriptPolicy';
import type { WorkerTranscriptPollingResponse } from '../../components/session-workspace/hooks/useWorkerTranscriptPolling';
import type { ActiveStreamControl, Provider, SteeringUiState } from '../../components/session-workspace/types';
import type { ChatMessage } from '../../lib/types';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

interface Target {
  key: string;
  sessionId: string;
  sessionUrl: string;
  provider: Provider;
  navigationEpoch: number;
}

interface FixtureItem {
  id: string;
  message: ChatMessage;
}

function page(target: Target, generation: string, items: FixtureItem[], lifecycle: 'active' | 'inactive'): WorkerTranscriptPollingResponse {
  return {
    schemaVersion: 1,
    generation,
    items: items.map((item, position) => ({
      position,
      itemId: item.id,
      message: item.message as unknown as Record<string, unknown>,
      fragmentedFields: [],
    })),
    fragments: [],
    operations: [],
    pagination: {
      totalItems: items.length,
      totalEntries: items.length,
      nextCursor: null,
    },
    conversation: {
      cwd: `/fixture/${target.sessionId}`,
      lifecycle: { status: lifecycle, persistedActiveTurn: lifecycle === 'active' },
      title: { status: 'available', value: `Fixture ${target.sessionId}` },
      representationRevision: `${generation}:${lifecycle}`,
    },
  };
}

function marker(message: ChatMessage): string {
  return message.text || message.thinking || message.toolUses?.[0]?.name || '';
}

export async function verifySessionReattachLive(assertions: string[]): Promise<void> {
  const a: Target = {
    key: 'codex:local:fixture:session-a',
    sessionId: 'session-a',
    sessionUrl: '/api/session/fixture/session-a?provider=codex',
    provider: 'codex',
    navigationEpoch: 1,
  };
  const b: Target = {
    key: 'codex:local:fixture:session-b',
    sessionId: 'session-b',
    sessionUrl: '/api/session/fixture/session-b?provider=codex',
    provider: 'codex',
    navigationEpoch: 2,
  };
  const reopenedA = { ...a, navigationEpoch: 3 };
  const c: Target = {
    key: 'codex:local:fixture:session-c',
    sessionId: 'session-c',
    sessionUrl: '/api/session/fixture/session-c?provider=codex',
    provider: 'codex',
    navigationEpoch: 4,
  };
  const historical: FixtureItem[] = [
    { id: 'a-user-old', message: { role: 'user', text: 'Earlier request' } },
    { id: 'a-answer-old', message: { role: 'assistant', text: 'Historical answer', phase: 'final_answer' } },
  ];
  const hidden: FixtureItem[] = [
    ...historical,
    { id: 'a-user-live', message: { role: 'user', text: 'Background request' } },
    { id: 'a-hidden-commentary', message: { role: 'assistant', text: 'Hidden commentary', phase: 'commentary' } },
    { id: 'a-hidden-tool', message: { role: 'assistant', text: '', toolUses: [{ name: 'Read', input: { file_path: 'README.md' } }] } },
  ];
  const runtime: Record<string, { activeTurn: boolean; activeTurnId: string | null }> = {
    [a.sessionId]: { activeTurn: true, activeTurnId: 'turn-a' },
    [b.sessionId]: { activeTurn: false, activeTurnId: null },
    [c.sessionId]: { activeTurn: true, activeTurnId: 'turn-c' },
  };
  const pages: Record<string, WorkerTranscriptPollingResponse> = {
    [a.sessionId]: page(a, 'a0', historical, 'active'),
    [b.sessionId]: page(b, 'b0', [{ id: 'b-answer', message: { role: 'assistant', text: 'Session B' } }], 'inactive'),
    [c.sessionId]: page(c, 'c0', [
      { id: 'c-user', message: { role: 'user', text: 'Stop fixture request' } },
      { id: 'c-work', message: { role: 'assistant', text: 'Work before Stop', phase: 'commentary' } },
    ], 'active'),
  };

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const activeKeyRef: { current: string | null } = { current: a.key };
  const streamControlRef: { current: ActiveStreamControl | null } = {
    current: {
      provider: 'codex',
      startKey: a.key,
      turnId: 'turn-a',
      sendToken: 'send:attached-a',
      interruptUrl: '/api/session/fixture/session-a/interrupt?provider=codex',
      steerUrl: '/api/session/fixture/session-a/steer?provider=codex',
    },
  };
  const pageRequests: Record<string, number> = { [a.sessionId]: 0, [b.sessionId]: 0, [c.sessionId]: 0 };
  const pageInFlight: Record<string, number> = { [a.sessionId]: 0, [b.sessionId]: 0, [c.sessionId]: 0 };
  const maxPageInFlight: Record<string, number> = { [a.sessionId]: 0, [b.sessionId]: 0, [c.sessionId]: 0 };
  let postRequests = 0;
  const lifecycle = { finished: 0 };
  const latestRef = { current: {
    responding: true,
    workerEnabled: false,
    reattached: null as ReattachedTurnView | null,
    messages: [] as string[],
  } };
  let stopReattachedView = () => {};

  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://cortex.local');
    if ((init?.method || 'GET').toUpperCase() !== 'GET') postRequests += 1;
    const sessionId = url.pathname.split('/').filter(Boolean).at(-1) === 'page'
      ? url.pathname.split('/').filter(Boolean).at(-2)!
      : url.pathname.split('/').filter(Boolean).at(-1)!;
    if (url.searchParams.get('runtime') === '1') {
      await wait(12);
      const value = runtime[sessionId] || { activeTurn: false, activeTurnId: null };
      return new Response(JSON.stringify({ ...value, pendingApproval: null, usageLimit: null }), {
        headers: { 'Content-Type': 'application/json', ETag: `"runtime:${sessionId}:${value.activeTurnId || 'idle'}:${value.activeTurn}"` },
      });
    }
    if (url.pathname.endsWith('/page')) {
      pageRequests[sessionId] = (pageRequests[sessionId] || 0) + 1;
      pageInFlight[sessionId] = (pageInFlight[sessionId] || 0) + 1;
      maxPageInFlight[sessionId] = Math.max(maxPageInFlight[sessionId] || 0, pageInFlight[sessionId]);
      let counted = true;
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(resolve, 20);
          init?.signal?.addEventListener('abort', () => {
            window.clearTimeout(timer);
            if (counted) {
              counted = false;
              pageInFlight[sessionId] -= 1;
            }
            reject(new DOMException('cancelled', 'AbortError'));
          }, { once: true });
        });
        return new Response(JSON.stringify(pages[sessionId]), {
          headers: { 'Content-Type': 'application/json', ETag: `"page:${pages[sessionId].generation}"` },
        });
      } finally {
        if (counted) pageInFlight[sessionId] -= 1;
      }
    }
    throw new Error(`Unexpected reattach fixture request: ${url.pathname}${url.search}`);
  };

  function Fixture({ target, attached, expectReattach }: {
    target: Target;
    attached: boolean;
    expectReattach: boolean;
  }) {
    const [responding, setResponding] = useState(attached || expectReattach);
    const [sendPreparing] = useState(false);
    const [reattachedTurn, setReattachedTurnView] = useState<ReattachedTurnView | null>(null);
    const [messages, setMessages] = useState<string[]>([]);
    const [, setStreamingReply] = useState(false);
    const [, setSteeringState] = useState<SteeringUiState>('idle');

    useLayoutEffect(() => {
      setMessages([]);
      setResponding(attached || expectReattach);
      if (attached) {
        streamControlRef.current = {
          provider: target.provider,
          startKey: target.key,
          turnId: 'turn-a',
          sendToken: `send:attached:${target.navigationEpoch}`,
          interruptUrl: target.sessionUrl.replace('?', '/interrupt?'),
          steerUrl: target.sessionUrl.replace('?', '/steer?'),
        };
      } else {
        streamControlRef.current = null;
      }
    }, [attached, expectReattach, target.key, target.navigationEpoch, target.provider, target.sessionUrl]);

    useRunningTurnReattach({
      activeKey: target.key,
      sessionUrl: target.sessionUrl,
      provider: target.provider,
      navigationEpoch: target.navigationEpoch,
      enabled: true,
      activeKeyRef,
      streamControlRef,
      setResponding,
      setStreamingReply,
      setSteeringState,
      setReattachedTurnView,
      onTurnFinished: () => { lifecycle.finished += 1; },
    });

    const candidate = workerSessionPageUrl(target.sessionUrl);
    const workerUrl = shouldObserveWorkerTranscript({
      workerEligible: !!candidate,
      sendPreparing,
      responding,
      activeKey: target.key,
      navigationEpoch: target.navigationEpoch,
      provider: target.provider,
      reattachedTurn,
    }) ? candidate : null;
    const onSnapshot = useCallback((value: Parameters<React.ComponentProps<typeof WorkerTranscriptChatBridge>['onSnapshot']>[0]) => {
      setMessages(value.messages.map(marker).filter(Boolean));
    }, []);
    stopReattachedView = () => {
      const control = streamControlRef.current;
      if (!control?.sendToken.startsWith('reattach:')) return;
      setReattachedTurnView((current) => (
        current?.key === control.startKey
        && current.turnId === control.turnId
        && current.provider === control.provider
          ? null
          : current
      ));
      streamControlRef.current = null;
      setResponding(false);
    };
    latestRef.current = { responding, workerEnabled: !!workerUrl, reattached: reattachedTurn, messages };

    return <>
      {workerUrl ? <WorkerTranscriptChatBridge
        url={workerUrl}
        conversationKey={target.key}
        navigationEpoch={target.navigationEpoch}
        sendEpoch={responding ? 1 : 0}
        onSnapshot={onSnapshot}
      /> : null}
      <div data-responding={responding} data-worker={!!workerUrl}>
        {messages.map((value) => <span key={value} data-transcript-marker={value}>{value}</span>)}
      </div>
    </>;
  }

  const render = async (target: Target, attached: boolean, expectReattach: boolean) => {
    activeKeyRef.current = target.key;
    root.render(<Fixture target={target} attached={attached} expectReattach={expectReattach} />);
    await wait(180);
  };
  const focus = async () => { window.dispatchEvent(new Event('focus')); await wait(180); };
  const current = () => latestRef.current;
  const finishedCount = () => lifecycle.finished;
  const count = (value: string) => current().messages.filter((item) => item === value).length;

  try {
    await render(a, true, false);
    check(current().responding && !current().workerEnabled && current().reattached === null, 'attached NDJSON turn enabled persisted polling');
    check(pageRequests[a.sessionId] === 0, 'attached NDJSON turn issued a worker page request');

    await render(b, false, false);
    check(pageRequests[b.sessionId] > 0, 'selected idle session did not mount its worker reader');
    pages[a.sessionId] = page(a, 'a1', hidden, 'active');

    await render(reopenedA, false, true);
    check(current().responding && current().workerEnabled, 'reattached owner did not keep control and enable persisted polling');
    check(current().reattached?.key === a.key && current().reattached?.turnId === 'turn-a'
      && current().reattached?.navigationEpoch === reopenedA.navigationEpoch, 'reattached owner identity is incomplete or stale');
    check(streamControlRef.current?.sendToken === 'reattach:turn-a'
      && streamControlRef.current.interruptUrl.includes('/interrupt')
      && streamControlRef.current.steerUrl.includes('/steer'), 'reattach did not preserve exact Stop/steer control');
    check(current().messages.includes('Hidden commentary') && current().messages.includes('Read'), 'hidden-period provider work was not visible after reopen');

    pages[a.sessionId] = page(a, 'a2', [
      ...hidden,
      { id: 'a-later-one', message: { role: 'assistant', thinking: 'Later reasoning', text: '' } },
    ], 'active');
    await focus();
    check(count('Later reasoning') === 1 && current().responding, 'first persisted update did not appear before terminal completion');

    pages[a.sessionId] = page(a, 'a3', [
      ...hidden,
      { id: 'a-later-one', message: { role: 'assistant', thinking: 'Later reasoning', text: '' } },
      { id: 'a-later-two', message: { role: 'assistant', text: 'Later commentary', phase: 'commentary' } },
    ], 'active');
    const automaticPollStarted = performance.now();
    while (count('Later commentary') === 0 && performance.now() - automaticPollStarted < 2_500) await wait(50);
    check(count('Later reasoning') === 1 && count('Later commentary') === 1,
      'one-second persisted polling did not publish updates automatically or duplicated provider order');

    runtime[a.sessionId] = { activeTurn: true, activeTurnId: null };
    await focus();
    check(current().responding && current().reattached?.turnId === 'turn-a' && finishedCount() === 0, 'Stop wind-down discarded reattach ownership before terminal state');

    pages[a.sessionId] = page(a, 'a4', [
      ...hidden,
      { id: 'a-later-one', message: { role: 'assistant', thinking: 'Later reasoning', text: '' } },
      { id: 'a-later-two', message: { role: 'assistant', text: 'Later commentary', phase: 'commentary' } },
      { id: 'a-final', message: { role: 'assistant', text: 'Final answer', phase: 'final_answer' } },
    ], 'inactive');
    await focus();
    check(count('Final answer') === 1 && current().responding, 'worker-first terminal order released controls or duplicated the final answer');

    runtime[a.sessionId] = { activeTurn: false, activeTurnId: null };
    await focus();
    check(!current().responding && current().reattached === null && streamControlRef.current === null && finishedCount() === 1,
      'runtime terminal state did not release reattach ownership exactly once');
    check(current().workerEnabled && count('Final answer') === 1, 'idle reconciliation unmounted worker polling or duplicated final output');

    await render(c, false, true);
    check(current().responding && current().reattached?.turnId === 'turn-c' && current().workerEnabled,
      'second reattach owner did not become controllable and observable');
    runtime[c.sessionId] = { activeTurn: true, activeTurnId: null };
    stopReattachedView();
    await focus();
    check(!current().responding && current().reattached === null && streamControlRef.current === null
      && current().workerEnabled && finishedCount() === 1,
    'Stop did not clear control/view immediately while preserving worker observation through wind-down');
    runtime[c.sessionId] = { activeTurn: false, activeTurnId: null };
    await focus();
    check(finishedCount() === 2 && current().workerEnabled, 'runtime-first terminal state did not reconcile exactly once');
    pages[c.sessionId] = page(c, 'c1', [
      { id: 'c-user', message: { role: 'user', text: 'Stop fixture request' } },
      { id: 'c-work', message: { role: 'assistant', text: 'Work before Stop', phase: 'commentary' } },
      { id: 'c-final', message: { role: 'assistant', text: 'Final after Stop', phase: 'final_answer' } },
    ], 'inactive');
    const lateFinalStarted = performance.now();
    while (count('Final after Stop') === 0 && performance.now() - lateFinalStarted < 2_500) await wait(50);
    check(count('Final after Stop') === 1 && finishedCount() === 2,
      'runtime-first terminal order lost or duplicated the later persisted final answer');
    check(postRequests === 0, 'reopening a turn started or mutated provider work');
    check(Object.values(maxPageInFlight).every((value) => value === 1),
      `reattach mounted overlapping worker reads per session: ${JSON.stringify(maxPageInFlight)}`);
    assertions.push('reattached owned Codex turn auto-polls hidden and later worker pages before terminal, preserves Stop/steer, excludes attached polling, and reconciles Stop plus both terminal orders without duplicate final rows');
  } finally {
    root.unmount();
    host.remove();
    window.fetch = originalFetch;
  }
}
