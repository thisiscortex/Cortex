import React, { useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageRow, AssistantTurnRow } from '@/components/chat/composites/MessageRow';
import { useWorkerTranscriptPolling, WorkerTranscriptReadError, type WorkerTranscriptPollingResponse } from '@/components/session-workspace/hooks/useWorkerTranscriptPolling';
import type { ChatMessage } from '@/lib/types';

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 30));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

/** Mounted regressions for content-only memoization and older-read priority. */
export async function verifyLoadMoreInteraction(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    let textReads = 0;
    let exported = 0;
    const message: ChatMessage = { role: 'user', get text() { textReads++; return 'unchanged **history**'; } };
    const renderMessage = (index: number) => root.render(<MessageRow msg={message} brand="codex" messageIndex={index} onExport={() => { exported = index; }} />);
    renderMessage(0);
    await wait();
    const before = textReads;
    renderMessage(200);
    await wait();
    check(textReads === before, 'prepend reformatted an unchanged message bubble');
    check(host.querySelector('.msg')?.getAttribute('data-message-index') === '200', 'memoization froze the row index');
    host.querySelector<HTMLButtonElement>('[aria-label="Export this turn"]')?.click();
    check(exported === 200, 'memoization froze the export callback');

    const assistant: ChatMessage = { role: 'assistant', get text() { textReads++; return 'same assistant answer'; } };
    root.render(<AssistantTurnRow messages={[assistant]} brand="codex" messageIndex={0} />);
    await wait();
    const turnReads = textReads;
    root.render(<AssistantTurnRow messages={[assistant]} brand="codex" messageIndex={200} />);
    await wait();
    check(textReads === turnReads, 'a new turn slice recomputed unchanged assistant content');
    root.render(<AssistantTurnRow messages={[{ ...assistant, text: 'changed answer' }]} brand="codex" messageIndex={200} />);
    await wait();
    check(host.textContent?.includes('changed answer'), 'changed assistant content was hidden by memoization');

    const payload = (generation: string, older = false): WorkerTranscriptPollingResponse => ({
      schemaVersion: 1, generation,
      items: [{ position: older ? 0 : 1, itemId: older ? 'old' : 'new', message: { role: 'assistant', text: older ? 'older' : 'latest' }, fragmentedFields: [] }],
      fragments: [], operations: [], pagination: { totalItems: 2, totalEntries: 2, nextCursor: older ? null : `${generation}-cursor` },
      conversation: { cwd: '/fixture', title: { status: 'unavailable' }, lifecycle: { status: 'inactive', persistedActiveTurn: false }, representationRevision: generation },
    });
    let latestReads = 0;
    let releaseRefresh: (() => void) | undefined;
    let olderUrl = '';
    let staleScenario = false;
    let rejectedCursor = false;
    const readPage = async (url: string) => {
      if (staleScenario) {
        if (!url.startsWith('/older/')) return payload(rejectedCursor ? 'd' : 'c');
        if (!rejectedCursor) {
          rejectedCursor = true;
          throw new WorkerTranscriptReadError(409, 'page_cursor_stale', 'The transcript page cursor is stale.');
        }
        olderUrl = url;
        return payload('d', true);
      }
      if (url.startsWith('/older/')) { olderUrl = url; return payload('b', true); }
      if (++latestReads === 1) return payload('a');
      return new Promise<WorkerTranscriptPollingResponse>((resolve) => { releaseRefresh = () => resolve(payload('b')); });
    };
    const ready: { current: ReturnType<typeof useWorkerTranscriptPolling> | null } = { current: null };
    function Probe({ epoch = 1 }: { epoch?: number }) {
      const poll = useWorkerTranscriptPolling({ enabled: true, url: '/load-more-fixture', navigationEpoch: epoch, intervalMs: 60_000, fetchPage: readPage, earlierUrl: cursor => `/older/${cursor}` });
      useEffect(() => { ready.current = poll; }, [poll]);
      return null;
    }
    root.render(<Probe />);
    await wait();
    await wait();
    check(ready.current?.state.active.generation === 'a', 'poll fixture did not open');
    const refreshing = ready.current.refresh();
    const earlier = ready.current.loadEarlier();
    check(olderUrl === '', 'older fetch raced the still-running refresh');
    check(releaseRefresh, 'refresh was not held');
    releaseRefresh();
    await refreshing;
    check(await earlier, 'load more returned busy instead of waiting for the poll');
    check(String(olderUrl) === '/older/b-cursor', 'queued load more used the pre-refresh cursor');
    await wait();
    check(ready.current.activeSnapshot.messages.length === 2, 'queued older page did not append to the fresh generation');
    staleScenario = true;
    root.render(<Probe epoch={2} />);
    await wait();
    await wait();
    check(await ready.current.loadEarlier(), 'stale cursor did not recover automatically');
    await wait();
    check(String(olderUrl) === '/older/d-cursor', 'recovery retried the stale cursor instead of rebasing');
    check(ready.current.error === null && String(ready.current.state.active.generation) === 'd', 'stale cursor left a persistent history error');
    check(ready.current.activeSnapshot.messages.length === 2, 'rebased history lost or duplicated messages');
  } finally {
    root.unmount();
    host.remove();
  }
  await verifyAutomaticBackfillAfterPoll();
  await verifyHotSourceChangePolling();
  await verifyFailedLoadMoreCleanup();
  await verifySemanticTurnBackfill();
  await verifySemanticTurnLimit();
}

/** A failed older-page worker read must release the loading row so ordinary
 * polling and Retry can recover without requiring session navigation. */
async function verifyFailedLoadMoreCleanup(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const conversation = { cwd: '/fixture', title: { status: 'unavailable' as const }, lifecycle: { status: 'inactive' as const, persistedActiveTurn: false }, representationRevision: 'failed-load' };
  const current: { value: ReturnType<typeof useWorkerTranscriptPolling> | null } = { value: null };
  const readPage = async (url: string): Promise<WorkerTranscriptPollingResponse> => {
    if (url.startsWith('/older/')) {
      throw new WorkerTranscriptReadError(503, 'page_worker_unavailable', 'The transcript worker did not start in time.');
    }
    return {
      schemaVersion: 1,
      generation: 'failed-load',
      items: [{ position: 1, itemId: 'latest', message: { role: 'assistant', text: 'latest' }, fragmentedFields: [] }],
      fragments: [], operations: [],
      pagination: { start: 1, totalItems: 2, totalEntries: 2, nextCursor: 'older' },
      conversation,
    };
  };
  function Probe() {
    const poll = useWorkerTranscriptPolling({ enabled: true, url: '/failed-load', navigationEpoch: 1, intervalMs: 60_000, fetchPage: readPage, earlierUrl: cursor => `/older/${cursor}` });
    useEffect(() => { current.value = poll; }, [poll]);
    return null;
  }
  try {
    root.render(<Probe />);
    await wait();
    await wait();
    check(current.value?.hasEarlier, 'failed-load fixture did not expose older history');
    check(!await current.value.loadEarlier(), 'failed older-page read reported success');
    await wait();
    check(current.value.loadingEarlier === false, 'failed older-page read left the loading row stuck');
    check(current.value.historyLoadProgress === null, 'failed older-page read left stale loading progress');
    check(current.value.error instanceof WorkerTranscriptReadError && current.value.error.code === 'page_worker_unavailable',
      'failed older-page read did not retain its retryable worker error');
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Repeated live appends keep the last-good page instead of flashing a read error. */
async function verifyHotSourceChangePolling(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const response = (generation: string): WorkerTranscriptPollingResponse => ({
    schemaVersion: 1,
    generation,
    items: [{ position: 0, itemId: generation, message: { role: 'assistant', text: generation }, fragmentedFields: [] }],
    fragments: [],
    operations: [],
    pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
    conversation: {
      cwd: '/fixture',
      title: { status: 'unavailable' },
      lifecycle: { status: 'inactive', persistedActiveTurn: false },
      representationRevision: generation,
    },
  });
  try {
    const current: { current: ReturnType<typeof useWorkerTranscriptPolling> | null } = { current: null };
    let reads = 0;
    let hotFailures = 0;
    let staleCursorFailures = 0;
    let nextError: WorkerTranscriptReadError | null = null;
    const readPage = async (): Promise<WorkerTranscriptPollingResponse> => {
      reads += 1;
      if (reads === 1) return response('hot-a');
      if (nextError) {
        const error = nextError;
        nextError = null;
        throw error;
      }
      if (hotFailures > 0) {
        hotFailures -= 1;
        throw new WorkerTranscriptReadError(409, 'page_source_changed', 'The transcript changed while its page was being read.');
      }
      if (staleCursorFailures > 0) {
        staleCursorFailures -= 1;
        throw new WorkerTranscriptReadError(409, 'page_cursor_stale', 'The transcript page cursor is stale.');
      }
      return response('hot-a2');
    };
    function Probe() {
      const poll = useWorkerTranscriptPolling({ enabled: true, url: '/hot-source', navigationEpoch: 1, intervalMs: 60_000, fetchPage: readPage });
      useEffect(() => { current.current = poll; }, [poll]);
      return null;
    }
    const currentError = (): Error | null => current.current?.error ?? null;
    root.render(<Probe />);
    await wait(); await wait();
    check(current.current?.state.active.generation === 'hot-a', 'hot-source fixture did not publish its last-good page');
    hotFailures = 2;
    await current.current!.refresh();
    await wait();
    check(current.current?.state.active.generation === 'hot-a' && current.current.error === null,
      'two expected source-change races replaced the last-good page or surfaced an error');
    nextError = new WorkerTranscriptReadError(503, 'page_worker_unavailable', 'The transcript worker is unavailable.');
    await current.current!.refresh();
    await wait();
    const workerError = currentError();
    check(workerError instanceof WorkerTranscriptReadError && workerError.status === 503,
      'a real polling error did not remain visible');
    hotFailures = 2;
    await current.current!.refresh();
    await wait();
    const retainedError = currentError();
    check(retainedError instanceof WorkerTranscriptReadError && retainedError.status === 503,
      'an expected source-change race cleared an earlier real polling error');
    staleCursorFailures = 2;
    await current.current!.refresh();
    await wait();
    const staleError = currentError();
    check(staleError instanceof WorkerTranscriptReadError && staleError.code === 'page_cursor_stale',
      'refresh silently hid a stale cursor instead of exposing it for rebase');
    await current.current!.refresh();
    await wait();
    check(String(current.current?.state.active.generation) === 'hot-a2' && current.current?.error === null,
      'polling wedged after a suppressed source-change race');

    const cold: { current: ReturnType<typeof useWorkerTranscriptPolling> | null } = { current: null };
    let coldFailures = 2;
    const unreadable = async (): Promise<WorkerTranscriptPollingResponse> => {
      coldFailures -= 1;
      throw new WorkerTranscriptReadError(409, 'page_source_changed', 'The transcript changed while its page was being read.');
    };
    function ColdProbe() {
      const poll = useWorkerTranscriptPolling({ enabled: true, url: '/cold-source', navigationEpoch: 2, intervalMs: 60_000, fetchPage: unreadable });
      useEffect(() => { cold.current = poll; }, [poll]);
      return null;
    }
    root.render(<ColdProbe />);
    await wait(); await wait();
    check(coldFailures === 0, 'cold-source fixture did not exercise both bounded read attempts');
    check(cold.current?.error instanceof WorkerTranscriptReadError && cold.current.error.code === 'page_source_changed',
      'a session without a last-good page hid a persistent source-change error');
  } finally {
    root.unmount();
    host.remove();
  }
}

/** One upward-scroll gesture must cross tool/update-only pages until it reaches
 * an earlier user turn. Raw entry pagination is not meaningful UI progress. */
async function verifySemanticTurnBackfill(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const conversation = { cwd: '/fixture', title: { status: 'unavailable' as const }, lifecycle: { status: 'inactive' as const, persistedActiveTurn: false }, representationRevision: 'semantic' };
  const page = (start: number, role: 'user' | 'assistant', cursor: string | null): WorkerTranscriptPollingResponse => ({
    schemaVersion: 1,
    generation: 'semantic',
    items: [{ position: start, itemId: `semantic-${start}`, message: { role, text: `${role}-${start}` }, fragmentedFields: [] }],
    fragments: [],
    operations: [],
    pagination: { start, totalItems: 3, totalEntries: 3, nextCursor: cursor },
    conversation,
  });
  const urls: string[] = [];
  let current: ReturnType<typeof useWorkerTranscriptPolling> | undefined;
  const readPage = async (url: string): Promise<WorkerTranscriptPollingResponse> => {
    urls.push(url);
    if (url === '/semantic') return page(2, 'assistant', 'semantic-1');
    if (url === '/older/semantic-1') return page(1, 'assistant', 'semantic-0');
    if (url === '/older/semantic-0') return page(0, 'user', null);
    throw new Error(`Unexpected semantic history URL: ${url}`);
  };
  function Probe() {
    const poll = useWorkerTranscriptPolling({ enabled: true, url: '/semantic', navigationEpoch: 1, intervalMs: 60_000, fetchPage: readPage, earlierUrl: cursor => `/older/${cursor}` });
    useEffect(() => { current = poll; }, [poll]);
    return null;
  }
  try {
    root.render(<Probe />);
    await wait();
    await wait();
    check(current?.activeSnapshot.messages.length === 1, 'semantic fixture did not open');
    check(await current.loadEarlier(), 'semantic load did not report progress');
    await wait();
    check(urls.includes('/older/semantic-1') && urls.includes('/older/semantic-0'), 'one load gesture stopped inside a tool-heavy turn');
    check(current.activeSnapshot.messages.some(message => message.role === 'user'), 'semantic load did not reach the earlier user boundary');
    check(current.historyLoadProgress === null, 'completed semantic load left a stale progress notice');
  } finally {
    root.unmount();
    host.remove();
  }
}

/** A pathological single turn must yield instead of monopolizing the renderer,
 * and a second user gesture must resume from the exact retained cursor. */
async function verifySemanticTurnLimit(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const conversation = { cwd: '/fixture', title: { status: 'unavailable' as const }, lifecycle: { status: 'inactive' as const, persistedActiveTurn: false }, representationRevision: 'semantic-limit' };
  const page = (start: number, role: 'user' | 'assistant', cursor: string | null): WorkerTranscriptPollingResponse => ({
    schemaVersion: 1,
    generation: 'semantic-limit',
    items: [{ position: start, itemId: `semantic-limit-${start}`, message: { role, text: `${role}-${start}` }, fragmentedFields: [] }],
    fragments: [],
    operations: [],
    pagination: { start, totalItems: 21, totalEntries: 21, nextCursor: cursor },
    conversation,
  });
  let current: ReturnType<typeof useWorkerTranscriptPolling> | undefined;
  const readPage = async (url: string): Promise<WorkerTranscriptPollingResponse> => {
    if (url === '/semantic-limit') return page(20, 'assistant', '19');
    const start = Number(url.slice('/older/'.length));
    if (!Number.isInteger(start) || start < 0 || start > 19) throw new Error(`Unexpected limited history URL: ${url}`);
    return page(start, start === 7 ? 'user' : 'assistant', start > 0 ? String(start - 1) : null);
  };
  function Probe() {
    const poll = useWorkerTranscriptPolling({ enabled: true, url: '/semantic-limit', navigationEpoch: 1, intervalMs: 60_000, fetchPage: readPage, earlierUrl: cursor => `/older/${cursor}` });
    useEffect(() => { current = poll; }, [poll]);
    return null;
  }
  try {
    root.render(<Probe />);
    await wait();
    await wait();
    check(await current?.loadEarlier(), 'limited semantic load did not report progress');
    await wait();
    check(current?.historyLoadProgress?.status === 'limited', 'pathological turn did not yield at the page budget');
    check(current.historyLoadProgress.pagesLoaded === 12, 'pathological turn used the wrong page budget');
    check(!current.activeSnapshot.messages.some(message => message.role === 'user'), 'pathological fixture reached its user boundary too early');
    check(await current.loadEarlier(), 'continued semantic load did not resume');
    await wait();
    check(current.activeSnapshot.messages.some(message => message.role === 'user'), 'continued semantic load did not reach the retained user boundary');
    check(current.historyLoadProgress === null, 'continued semantic load left a stale limit notice');
  } finally {
    root.unmount();
    host.remove();
  }
}

/** A refresh can start after a staged cursor commits but before its passive
 * backfill effect runs. Completing that unchanged refresh must release work. */
async function verifyAutomaticBackfillAfterPoll(): Promise<void> {
  for (const navigateAway of [false, true]) {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let latestReads = 0;
    let olderReads = 0;
    let queuedRefresh = false;
    let releasePoll: (() => void) | undefined;
    let current: ReturnType<typeof useWorkerTranscriptPolling> | undefined;
    const conversation = { cwd: '/fixture', title: { status: 'unavailable' as const }, lifecycle: { status: 'inactive' as const, persistedActiveTurn: false }, representationRevision: 'fixture' };
    const complete = (generation: string): WorkerTranscriptPollingResponse => ({
      schemaVersion: 1, generation,
      items: [{ position: 0, itemId: generation, message: { role: 'assistant', text: generation }, fragmentedFields: [] }],
      fragments: [], operations: [], pagination: { start: 0, totalItems: 1, totalEntries: 1, nextCursor: null }, conversation,
    });
    const partial: WorkerTranscriptPollingResponse = {
      schemaVersion: 1, generation: 'replacement', items: [],
      fragments: [{ position: 1, itemId: 'replacement', field: 'text', fragmentId: 'text', offsetBytes: 0, totalBytes: 8, text: 'complete' }],
      operations: [], pagination: { start: 1, totalItems: 1, totalEntries: 2, nextCursor: 'replacement-cursor' }, conversation,
    };
    const readPage = async (url: string): Promise<WorkerTranscriptPollingResponse> => {
      if (url === '/backfill-other') return complete('other');
      if (url.startsWith('/older/')) {
        olderReads++;
        check(url === '/older/replacement-cursor', 'automatic backfill used the wrong cursor');
        return { ...partial, items: [{ position: 0, itemId: 'replacement', message: { role: 'assistant', text: '' }, fragmentedFields: [{ field: 'text' }] }], fragments: [], pagination: { ...partial.pagination, start: 0, nextCursor: null } };
      }
      latestReads++;
      if (latestReads === 1) return complete('initial');
      if (latestReads === 2) return partial;
      return new Promise(resolve => { releasePoll = () => resolve(partial); });
    };
    function Probe({ other = false }: { other?: boolean }) {
      const poll = useWorkerTranscriptPolling({ enabled: true, url: other ? '/backfill-other' : '/backfill-race', navigationEpoch: other ? 2 : 1, intervalMs: 60_000, fetchPage: readPage, earlierUrl: cursor => `/older/${cursor}` });
      useLayoutEffect(() => {
        current = poll;
        if (poll.state.staged && !queuedRefresh) {
          queuedRefresh = true;
          void poll.refresh();
        }
      }, [poll]);
      return null;
    }
    try {
      root.render(<Probe />);
      await wait();
      await wait();
      check(current?.state.active.generation === 'initial', 'backfill race fixture did not open');
      await current.refresh();
      await wait();
      check(releasePoll && latestReads === 3, 'layout refresh did not capture the staged-cursor race');
      check(olderReads === 0, 'backfill must wait for the active poll');
      window.dispatchEvent(new Event('focus'));
      check(latestReads === 3, 'waiting backfill allowed another poll to overtake it');
      if (navigateAway) { root.render(<Probe other />); await wait(); }
      releasePoll();
      await wait();
      await wait();
      if (navigateAway) {
        check(olderReads === 0, 'old navigation fetched history after its poll finished');
        check(String(current?.state.active.generation) === 'other', 'queued backfill overwrote the new navigation');
      } else {
        check(Number(olderReads) === 1, 'automatic backfill was dropped after an unchanged poll finished');
        check(current?.state.staged === null, 'automatic replacement did not finish');
        check(current?.activeSnapshot.messages[0]?.text === 'complete', 'automatic backfill failed to assemble the full message');
      }
    } finally { root.unmount(); host.remove(); }
  }
}
