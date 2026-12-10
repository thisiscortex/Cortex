import React, { Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronDown } from 'lucide-react';
import { useSessionCatalog } from '../../components/session-workspace/hooks/useSessionCatalog';
import type { EngineKind } from '../../lib/engines/types';
import type { Project } from '../../lib/types';
import type { SessionCatalogRow } from '../../lib/session-catalog/types';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export async function verifyConditionalCatalog(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), original = window.fetch;
  let projects: Project[] | null = null, commits = 0, rowRenders = 0, requests = 0, generation = 1;
  const calls: { provider: string; cursor: string | null; forced: boolean; validator: string | null; status: number }[] = [];
  let retry!: () => void;
  const row = (provider: EngineKind, id: string, slug: string, updatedAt: number): SessionCatalogRow => ({
    provider, homeIdentity: 'fixture', sessionId: id, slug, projectLabel: slug, title: id, updatedAt,
  });
  const heads = (provider: EngineKind, visible: SessionCatalogRow[]) => ({
    projectionVersion: 1, provider, homeIdentity: 'fixture', generation: `g-${generation}`,
    coverage: { complete: true },
    projects: [...new Set(visible.map((item) => item.slug))].map((slug) => ({
      slug, projectLabel: slug, sessions: visible.filter((item) => item.slug === slug),
      indexedSessionCount: visible.filter((item) => item.slug === slug).length,
      nextCursor: null, pinned: false, pinRank: null, projectWritable: true,
    })),
  });
  let rows = [row('codex', 'old-a', 'a', 1), row('codex', 'old-b', 'b', 2)];
  window.fetch = async (input, init) => {
    requests++;
    const url = new URL(String(input), 'http://cortex.local');
    const provider = url.searchParams.get('provider') as EngineKind;
    const cursor = url.searchParams.get('cursor'), forced = url.searchParams.get('refresh') === '1';
    const validator = new Headers(init?.headers).get('if-none-match');
    const etag = `"catalog-${provider}-${generation}"`;
    const status = !cursor && !forced && validator === etag ? 304 : 200;
    calls.push({ provider, cursor, forced, validator, status });
    await wait(20);
    if (status === 304) return new Response(null, { status, headers: { ETag: etag } });
    const visible = provider === 'codex' ? rows : [row(provider, 'provider-row', 'provider-project', 1)];
    return Response.json(heads(provider, visible), { headers: { ETag: etag } });
  };
  function ProjectRow({ project }: { project: Project }) {
    rowRenders++;
    return <div><ChevronDown />{project.sessions.map(session => <span key={session.sessionId}>{session.sessionId}</span>)}</div>;
  }
  function Fixture({ provider }: { provider: EngineKind }) {
    const catalog = useSessionCatalog(provider, 0); projects = catalog.projects; retry = catalog.retry;
    return <Profiler id="sidebar" onRender={() => { commits++; }}>
      {catalog.projects?.map(project => <ProjectRow key={project.slug} project={project} />)}
    </Profiler>;
  }
  const render = (provider: EngineKind) => root.render(<Fixture provider={provider} />);
  try {
    render('codex'); await wait(150);
    const before = projects as Project[] | null;
    check(before?.length === 2, 'initial catalog paging did not finish');
    const stable = before!, oldB = stable.find(p => p.slug === 'b')!, oldA = stable.find(p => p.slug === 'a')!.sessions[0];
    const beforeCommits = commits, beforeRows = rowRenders, beforeRequests = requests;
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange')); await wait(150);
    check(requests === beforeRequests + 1 && calls.at(-1)?.status === 304, 'unchanged refresh must make only one small GET');
    check(commits === beforeCommits && rowRenders === beforeRows && projects === before,
      '304 changed project identity or rendered sidebar rows/ChevronDown');

    // Real visible cadence, worst phase just after the completed 304.
    const started = performance.now(); generation++; rows = [row('codex', 'new-session', 'a', 3), ...rows];
    while (!host.textContent?.includes('new-session') && performance.now() - started < 10_000) await wait(20);
    const latency = performance.now() - started;
    check(host.textContent?.includes('new-session') && latency <= 10_000, `new session exceeded 10 s: ${latency}`);
    const current = projects as Project[] | null;
    check(current?.find(p => p.slug === 'b') === oldB, 'unchanged project moved in sort order but lost identity');
    check(current?.find(p => p.slug === 'a')?.sessions.find(s => s.sessionId === 'old-a') === oldA,
      'unchanged session in changed project lost identity');
    retry(); await wait(150);
    check(calls.some(call => call.forced && call.validator === null), 'retry must force an unconditional refresh=1 walk');
    render('claude'); await wait(150);
    check(host.textContent?.includes('provider-row') && !host.textContent?.includes('new-session'), 'provider switch leaked cached rows');
    check(calls.find(call => call.provider === 'claude')?.validator === null, 'provider switch reused another validator');
    assertions.push(`catalog conditional proof: zero no-change sidebar/ChevronDown commits; new session ${latency.toFixed(1)} ms; heads, force/provider switch and structural sharing`);
  } finally { root.unmount(); host.remove(); window.fetch = original; }
}
