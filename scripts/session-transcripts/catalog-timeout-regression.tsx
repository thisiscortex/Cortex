import React from 'react';
import { createRoot } from 'react-dom/client';
import { useSessionCatalog } from '@/components/session-workspace/hooks/useSessionCatalog';
import type { EngineKind } from '@/lib/engines/types';

const wait = (ms = 45) => new Promise((resolve) => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export async function verifyCatalogTimeoutRecovery() {
  const originalFetch = window.fetch;
  const originalSetTimeout = window.setTimeout;
  const originalClearTimeout = window.clearTimeout;
  let clock = 0;
  let sequence = -1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const firstBudget = process.env.NODE_ENV === 'development' ? 60_000 : 12_000;
  window.setTimeout = ((handler: TimerHandler, delay = 0, ...args: unknown[]) => {
    if (typeof handler !== 'function' || delay < 10_000) return originalSetTimeout(handler, delay, ...args);
    const id = sequence--;
    timers.set(id, { at: clock + delay, run: () => handler(...args) });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined && id < 0) timers.delete(id);
    else originalClearTimeout(id);
  }) as typeof window.clearTimeout;
  const advance = async (ms: number) => {
    const end = clock + ms;
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      clock = due[1].at; timers.delete(due[0]); due[1].run(); await wait(0);
    }
    clock = end; await wait();
  };
  type Pending = { provider: string; view: string; cursor: string | null; signal: AbortSignal; resolve: (response: Response) => void; ignoreAbort: boolean };
  const requests: Pending[] = [];
  window.fetch = (input, init) => new Promise<Response>((resolve, reject) => {
    const url = new URL(String(input), 'http://fixture');
    const request: Pending = { provider: url.searchParams.get('provider')!, view: url.searchParams.get('view')!, cursor: url.searchParams.get('cursor'), signal: init!.signal!, resolve, ignoreAbort: false };
    requests.push(request);
    request.signal.addEventListener('abort', () => { if (!request.ignoreAbort) reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
  const catalogRow = (request: Pending, id: string, updatedAt = 1) => ({
    provider: request.provider, homeIdentity: 'fixture', slug: 'project', projectLabel: 'Project', sessionId: id, title: id, updatedAt,
  });
  const respond = (request: Pending, id: string, nextCursor: string | null = null) => {
    request.resolve(Response.json(request.view === 'project'
      ? { projectionVersion: 1, provider: request.provider, homeIdentity: 'fixture', generation: `g-${request.provider}`, slug: 'project',
          sessions: [catalogRow(request, id, 2)], indexedSessionCount: nextCursor ? 3 : 2, nextCursor }
      : { projectionVersion: 1, provider: request.provider, homeIdentity: 'fixture', generation: `g-${request.provider}`, coverage: { complete: true },
          projects: [{ slug: 'project', projectLabel: 'Project', sessions: [catalogRow(request, id)], indexedSessionCount: nextCursor ? 3 : 1,
            nextCursor, pinned: false, pinRank: null, projectWritable: true }] }));
  };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  function Probe({ provider }: { provider: EngineKind }) {
    const catalog = useSessionCatalog(provider, 0);
    const page = catalog.projectPages.get('project');
    return <div data-provider={provider} data-count={catalog.projects?.reduce((sum, project) => sum + project.sessions.length, 0) ?? -1}
      data-error={catalog.error || ''} data-page-error={page?.error || ''} data-page-status={page?.status || ''}
      data-desired-depth={page?.desiredDepth ?? -1}>{catalog.projects?.flatMap((project) => project.sessions).map((session) => session.sessionId).join(',')}
      <button onClick={catalog.retry}>Retry fixture</button>
      <button onClick={() => catalog.loadMore('project')}>Load more fixture</button>
      <button onClick={() => catalog.retryProject('project')}>Retry page fixture</button>
    </div>;
  }
  const render = async (provider: EngineKind) => { root.render(<Probe provider={provider} />); await wait(); };
  const view = () => host.querySelector<HTMLElement>('[data-count]')!;
  const latest = () => requests[requests.length - 1];

  try {
    await render('claude');
    const cold = latest();
    await advance(firstBudget === 60_000 ? 49_000 : 11_000);
    check(!cold.signal.aborted && !view().dataset.error, 'Cold initial catalog was aborted before its configured deadline');
    respond(cold, 'claude-first', 'page-two'); await wait();
    check(view().dataset.count === '1', 'Project heads did not publish');
    host.querySelectorAll<HTMLButtonElement>('button')[1].click(); await wait();
    const second = latest(); await advance(8_000);
    check(!second.signal.aborted && second.view === 'project', 'Project page inherited the elapsed head timeout');
    respond(second, 'claude-second', 'page-three'); await wait();
    check(view().dataset.count === '2', 'Successful project page did not append');
    host.querySelectorAll<HTMLButtonElement>('button')[1].click(); await wait();
    const third = latest(); await advance(12_001);
    check(third.signal.aborted && view().dataset.pageError?.includes('12'), 'Project page timeout did not stay local');
    check(view().dataset.count === '2', 'Project page timeout discarded last-good rows');

    await render('grok');
    latest().resolve(Response.json({ error: 'fixture initial failure' }, { status: 503 })); await wait();
    check(view().dataset.count === '0' && !!view().dataset.error, 'Initial error did not settle loading');
    host.querySelector<HTMLButtonElement>('button')!.click(); await wait();
    respond(latest(), 'grok-first', 'later'); await wait();
    check(view().dataset.count === '1' && !view().dataset.error, 'Initial failure poisoned the cache and blocked progressive retry');

    host.querySelectorAll<HTMLButtonElement>('button')[1].click(); await wait();
    const oldProvider = latest(); oldProvider.ignoreAbort = true;
    check(oldProvider.view === 'project' && view().dataset.pageStatus === 'loading', 'provider-switch fixture did not start a project page');
    await render('kimi');
    check(oldProvider.signal.aborted, 'Provider switch did not abort the old catalog request');
    check(timers.size === 1, 'Provider switch left the old page deadline alive when transport ignored abort');
    respond(oldProvider, 'grok-late'); await wait();
    check(view().dataset.provider === 'kimi' && !view().textContent?.includes('grok-late'), 'Late response crossed the provider boundary');
    respond(latest(), 'kimi-current'); await wait();
    check(view().textContent?.includes('kimi-current'), 'New provider did not recover after navigation');

    await render('grok');
    check(view().dataset.pageStatus === 'idle' && view().dataset.desiredDepth === '5', 'returning provider kept aborted loading/depth state');
    respond(latest(), 'grok-return', 'later'); await wait();

    await render('meta');
    const bounded = latest(); await advance(firstBudget + 1);
    check(bounded.signal.aborted && view().dataset.error?.includes(String(firstBudget / 1000)), 'Initial request is no longer bounded');
    host.querySelector<HTMLButtonElement>('button')!.click(); await wait();
    const unmounted = latest(); unmounted.ignoreAbort = true;
    root.render(null); await wait();
    check(unmounted.signal.aborted, 'Unmount did not abort the pending request');
    check(Number(timers.size) === 0, 'Unmount left a catalog deadline or refresh timer behind');
  } finally {
    root.unmount(); host.remove(); window.fetch = originalFetch;
    window.setTimeout = originalSetTimeout; window.clearTimeout = originalClearTimeout;
  }
}
