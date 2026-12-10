import React, { Profiler, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LocalPanel } from '../../components/session-workspace/LocalPanel';
import { LocalProjectGroup, projectActiveKey } from '../../components/session-workspace/LocalProjectGroup';
import { useSubscriberStatus } from '../../components/session-workspace/hooks/useSubscriberStatus';
import { refreshSubscriberNow } from '../../components/session-workspace/subscriberPoller';
import { localSessionReadOnly } from '../../components/session-workspace/localSessionReadOnly';
import { useSessionPins, type SessionPinsState } from '../../components/session-workspace/hooks/useSessionPins';
import { registerSidebarFolder, moveSidebarSession, sidebarFolderForSession, useSidebarFolders } from '../../components/session-workspace/hooks/useSidebarFolders';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import { sessionActivityKey } from '../../lib/session-activity';
import type { Project } from '../../lib/types';
import type { SidebarSession } from '../../components/session-workspace/pendingSessionRows';
import type { SessionAttention } from '../../components/session-workspace/hooks/useSessionAttention';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
export async function verifySidebarHygiene(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), original = window.fetch, originalConfirm = window.confirm, originalAlert = window.alert;
  const originalClaudeSessions = window.claudeSessions;
  const sidebarFolderKey = 'cortex.sidebar-folders', savedSidebarFolders = localStorage.getItem(sidebarFolderKey);
  localStorage.removeItem(sidebarFolderKey);
  let status = { enabled: false, providers: { codex: false }, email: 'fixture', latestResume: null as Record<string, string> | null };
  const pinnedRefsByProvider: Record<string, Array<{ slug: string; sessionId: string }>> = {
    codex: [{ slug: 'first', sessionId: 'older-pin' }], claude: [],
  };
  let deferPinMutations = false, activePinMutations = 0, maxActivePinMutations = 0;
  const deferredPinMutations: Array<{ provider: string; body: Record<string, any>; resolve: (response: Response) => void }> = [];
  let deferResolvers = false;
  const deferredResolvers: Array<{ provider: string; refs: Array<{ slug: string; sessionId: string }>; resolve: (response: Response) => void }> = [];
  let projectDeleteBody: Record<string, unknown> = { ok: true, deletedSessionIds: ['fixture-session', 'new-session'], remainingSessionIds: [], failed: [] };
  let notifications = 0, commits = 0, labelReads = 0, deleted = '', opened = '';
  const notify = () => { notifications++; };
  let toggle!: () => void;
  const resolvedResponse = (provider: string, refs: Array<{ slug: string; sessionId: string }>) => Response.json({
    projectionVersion: 1, provider, homeIdentity: 'fixture', generation: 'fixture', coverage: { complete: true },
    rows: refs.map((ref) => ({ provider, homeIdentity: 'fixture', slug: ref.slug, projectLabel: ref.slug === 'first' ? 'First' : ref.slug,
      sessionId: ref.sessionId, title: ref.sessionId === 'older-pin' ? 'Older pinned' : ref.sessionId, updatedAt: 0 })),
  });
  window.fetch = async (input, init) => {
    await wait(20);
    const url = String(input);
    if (url.includes('/api/subscriber')) return Response.json(status);
    if (url.includes('/api/session-pins')) {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const provider = body.provider || new URL(url, 'http://fixture').searchParams.get('provider') || 'codex';
      if (init?.method === 'PUT') {
        const apply = () => {
          const current = pinnedRefsByProvider[provider] ?? [];
          if (typeof body.pinned === 'boolean') {
            const remaining = current.filter((pin) => pin.slug !== body.slug || pin.sessionId !== body.sessionId);
            pinnedRefsByProvider[provider] = body.pinned ? [...remaining, { slug: body.slug, sessionId: body.sessionId }] : remaining;
          }
          return Response.json({ pins: pinnedRefsByProvider[provider] ?? [] });
        };
        if (!deferPinMutations) return apply();
        activePinMutations += 1; maxActivePinMutations = Math.max(maxActivePinMutations, activePinMutations);
        return new Promise<Response>((resolve) => deferredPinMutations.push({ provider, body, resolve: (response) => {
          activePinMutations -= 1; resolve(response);
        } }));
      }
      return Response.json({ pins: pinnedRefsByProvider[provider] ?? [] });
    }
    if (url.includes('/api/session-catalog/resolve')) {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const provider = body.provider || 'codex';
      const refs = Array.isArray(body.refs) ? body.refs : [];
      if (deferResolvers) return new Promise<Response>((resolve) => deferredResolvers.push({ provider, refs, resolve }));
      return resolvedResponse(provider, refs);
    }
    if (url.includes('/api/project-tags/assignments')) return Response.json({ assignments: {} });
    if (url.includes('/api/project-tags')) return Response.json({ tags: [] });
    if (url.includes('/api/projects/') && init?.method === 'DELETE') return Response.json(projectDeleteBody);
    return Response.json({ ok: true });
  };
  window.confirm = () => true;
  window.alert = () => {};
  window.claudeSessions = { ...(originalClaudeSessions ?? {}), chatLock: {
    ...(originalClaudeSessions?.chatLock ?? {}),
    status: async () => [],
    capabilities: async () => ({ available: true, touchId: false }),
    onChanged: () => () => {},
  } as NonNullable<typeof window.claudeSessions>['chatLock'] } as typeof window.claudeSessions;
  function StatusFixture() {
    const state = useSubscriberStatus(notify);
    toggle = () => state.setRemoteResume({ ...state.remoteResume, codex: true });
    return <span>{String(state.remoteResume.codex)}:{state.resumeEmail}</span>;
  }
  try {
    root.render(<Profiler id="status" onRender={() => { commits++; }}><StatusFixture /></Profiler>); await wait(100);
    const before = commits; await refreshSubscriberNow(); await wait(80);
    check(commits === before, 'unchanged subscriber response committed its status slice');
    toggle(); await wait(40); await refreshSubscriberNow(); await wait(40);
    check(String(host.textContent) === 'false:fixture', 'unchanged server status failed to repair an optimistic toggle');
    status = { ...status, enabled: true, providers: { codex: true }, latestResume: { ts: 'baseline', event: 'resume_done' } };
    await refreshSubscriberNow(); await wait(50);
    check(String(host.textContent) === 'true:fixture' && notifications === 0, 'provider update or historical notification baseline failed');
    status = { ...status, latestResume: { ts: 'new', event: 'resume_started' } }; await refreshSubscriberNow(); await wait(50);
    check(Number(notifications) === 1, 'new resume notification was lost');
    root.unmount();

    let pinProbe: SessionPinsState | null = null;
    function PinProbe({ provider, refreshKey }: { provider: 'codex' | 'claude'; refreshKey: string }) {
      pinProbe = useSessionPins(provider, true, 'pin failed', refreshKey);
      return <span data-pin-probe>{pinProbe.pins.map((pin) => pin.sessionId).join(',')}|{[...pinProbe.resolvedSessions.keys()].join(',')}</span>;
    }
    const pinRoot = createRoot(host);
    pinnedRefsByProvider.codex = [];
    pinRoot.render(<PinProbe provider="codex" refreshKey="rapid" />); await wait(80);
    deferPinMutations = true;
    pinProbe!.setPinned('first', 'rapid-a', true);
    pinProbe!.setPinned('first', 'rapid-b', true);
    await wait(60);
    check(deferredPinMutations.length === 1 && maxActivePinMutations === 1, 'rapid pin mutations were not serialized');
    const firstMutation = deferredPinMutations.shift()!;
    pinnedRefsByProvider.codex = [{ slug: 'first', sessionId: 'rapid-a' }];
    firstMutation.resolve(Response.json({ pins: pinnedRefsByProvider.codex }));
    await wait(60);
    check(deferredPinMutations.length === 1 && maxActivePinMutations === 1, 'second pin mutation started before the first settled');
    const secondMutation = deferredPinMutations.shift()!;
    pinnedRefsByProvider.codex = [{ slug: 'first', sessionId: 'rapid-a' }, { slug: 'first', sessionId: 'rapid-b' }];
    secondMutation.resolve(Response.json({ pins: pinnedRefsByProvider.codex }));
    await wait(80);
    check(pinProbe!.pins.map((pin) => pin.sessionId).join(',') === 'rapid-a,rapid-b', 'serialized pins lost a rapid optimistic mutation');
    deferPinMutations = false;

    pinnedRefsByProvider.codex = [{ slug: 'first', sessionId: 'delete-pin' }, { slug: 'first', sessionId: 'keep-pin' }];
    pinRoot.render(<PinProbe provider="codex" refreshKey="delete-pin-base" />); await wait(100);
    check(pinProbe!.resolvedSessions.has('first\0delete-pin') && pinProbe!.resolvedSessions.has('first\0keep-pin'),
      'delete-pin fixture did not resolve its baseline rows');
    deferResolvers = true;
    const deletePinRequestStart = deferredResolvers.length;
    pinRoot.render(<PinProbe provider="codex" refreshKey="delete-pin-pending" />); await wait(70);
    const deletePinRequestIndex = deferredResolvers.findIndex((request, index) => index >= deletePinRequestStart
      && request.provider === 'codex' && request.refs.some((ref) => ref.sessionId === 'delete-pin'));
    check(deletePinRequestIndex >= 0, 'delete-pin fixture did not start its deferred resolver');
    const deletePinRequest = deferredResolvers.splice(deletePinRequestIndex, 1)[0];
    pinProbe!.discardDeletedSession('first', 'delete-pin'); await wait(30);
    check(pinProbe!.pins.map((pin) => pin.sessionId).join(',') === 'keep-pin'
      && !pinProbe!.resolvedSessions.has('first\0delete-pin') && pinProbe!.resolvedSessions.has('first\0keep-pin'),
      'pin delete cleanup removed unrelated state or retained the deleted pin');
    deletePinRequest.resolve(resolvedResponse(deletePinRequest.provider, deletePinRequest.refs)); await wait(50);
    check(!pinProbe!.resolvedSessions.has('first\0delete-pin') && pinProbe!.resolvedSessions.has('first\0keep-pin'),
      'late pin resolver restored a deleted pin');
    deferResolvers = false;

    deferResolvers = true;
    pinnedRefsByProvider.codex = [{ slug: 'first', sessionId: 'stale-codex' }];
    pinnedRefsByProvider.claude = [{ slug: 'claude-project', sessionId: 'current-claude' }];
    pinRoot.render(<PinProbe provider="codex" refreshKey="stale-codex" />); await wait(60);
    pinRoot.render(<PinProbe provider="claude" refreshKey="current-claude" />); await wait(60);
    const staleResolve = deferredResolvers.find((request) => request.provider === 'codex');
    const currentResolve = deferredResolvers.find((request) => request.provider === 'claude');
    check(staleResolve && currentResolve, 'provider-switch resolver fixtures did not start');
    currentResolve.resolve(resolvedResponse(currentResolve.provider, currentResolve.refs)); await wait(40);
    staleResolve.resolve(resolvedResponse(staleResolve.provider, staleResolve.refs)); await wait(40);
    check(pinProbe!.pins[0]?.sessionId === 'current-claude'
      && pinProbe!.resolvedSessions.has('claude-project\0current-claude')
      && !pinProbe!.resolvedSessions.has('first\0stale-codex'), 'stale provider resolver overwrote the current pin metadata');
    deferResolvers = false;
    pinRoot.unmount();
    pinnedRefsByProvider.codex = [{ slug: 'first', sessionId: 'older-pin' }];

    const folderId = registerSidebarFolder('codex', '/fixture/delete-race', 'Delete race');
    moveSidebarSession('codex', 'placement-source', 'delete-moved', folderId);
    moveSidebarSession('codex', 'placement-source', 'keep-moved', folderId);
    const placementProjects: Project[] = [{
      slug: 'placement-source', label: 'Placement source',
      sessions: [{ sessionId: 'native-control', title: 'Native control', mtime: 100 }],
    }];
    let folderProbe: ReturnType<typeof useSidebarFolders> | null = null;
    function FolderProbe() {
      folderProbe = useSidebarFolders('codex', placementProjects, true, 'placement-delete-race');
      return <span data-folder-probe>{folderProbe.projects?.flatMap((project) => project.sessions.map((session) => session.sessionId)).join(',')}</span>;
    }
    deferResolvers = true;
    const placementRequestStart = deferredResolvers.length;
    const folderRoot = createRoot(host);
    folderRoot.render(<FolderProbe />); await wait(70);
    check(deferredResolvers.slice(placementRequestStart).some((request) => request.refs.some((ref) => ref.sessionId === 'delete-moved')),
      'placement delete fixture did not start its deferred resolver');
    folderProbe!.discardDeletedSession('placement-source', 'delete-moved'); await wait(50);
    check(sidebarFolderForSession('codex', 'placement-source', 'delete-moved') === undefined
      && sidebarFolderForSession('codex', 'placement-source', 'keep-moved') === folderId,
      'placement delete cleanup removed unrelated placement or retained deleted metadata');
    const placementRequests = deferredResolvers.splice(placementRequestStart);
    for (const request of placementRequests) request.resolve(resolvedResponse(request.provider, request.refs));
    await wait(100);
    check(!folderProbe!.projects?.some((project) => project.sessions.some((session) => session.sessionId === 'delete-moved'))
      && folderProbe!.projects?.some((project) => project.sessions.some((session) => session.sessionId === 'keep-moved')),
      'late placement resolver restored deleted row or lost unrelated moved row');
    deferResolvers = false;
    folderRoot.unmount();

    const rowRoot = createRoot(host);
    const project = { slug: 'fixture-project', get label() { labelReads++; return 'Fixture project'; },
      sessions: [{ sessionId: 'fixture-session', title: 'Fixture session', mtime: Date.now() }] } as Project;
    let removalReceipt: { slug: string; deletedSessionIds?: readonly string[]; projectRemoved?: boolean } | null = null;
    const remove = (slug: string, _source?: string, deletedSessionIds?: readonly string[], projectRemoved?: boolean) => {
      deleted = slug; removalReceipt = { slug, deletedSessionIds, projectRemoved };
    };
    const openChat = (key: string) => { opened = key; };
    const quickSessionProjects: Project[] = [];
    const quickSessionCount = () => quickSessionProjects.length;
    const newSession = async (target: Project) => { quickSessionProjects.push(target); };
    const deleteSession = () => {};
    const pageState = { indexedSessionCount: 2, nextCursor: null, pinned: false, pinRank: null, pinning: false,
      desiredDepth: 5, status: 'idle' as const, error: null, projectWritable: true };
    const props = { project, activeKey: null, openChat, provider: 'codex' as const, onNewSession: newSession,
      onSessionDeleted: deleteSession, onProjectDirectoryDeleted: remove, pageState };
    const emptyKeys = new Set<string>();
    const emptyAttention = new Map<string, SessionAttention>();
    const render = (key: string | null, tick: number, workingSessionKeys = emptyKeys, sessionAttention: ReadonlyMap<string, SessionAttention> = emptyAttention) => rowRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <span>{tick}</span><LocalProjectGroup {...props} activeKey={key} workingSessionKeys={workingSessionKeys} sessionAttention={sessionAttention} />
    </div></NativeViewOcclusionProvider>);
    render(null, 0); await wait(200);
    const beforeReads = labelReads;
    render(null, 1); await wait(100); render(null, 2); await wait(100);
    check(labelReads === beforeReads, 'unchanged project row rendered on parent-only updates');
    const row = host.querySelector<HTMLElement>('.session-item'); check(row, 'sidebar fixture did not mount its session'); row.click();
    check(opened === 'codex:local:fixture-project:fixture-session', 'memo boundary lost open-session callback');
    render(opened, 3); await wait(80);
    check(host.querySelector('.session-item.active'), 'memo boundary lost active selection');
    const dotStarted = performance.now();
    render(opened, 4, new Set([sessionActivityKey('codex', 'fixture-session')])); await wait(80);
    check(host.querySelector('[data-session-working]') && performance.now() - dotStarted <= 1500, 'memo boundary delayed working-dot update');
    render(opened, 5); await wait(80);
    check(!host.querySelector('[data-session-working]'), 'memo boundary retained completed working dot');
    const attention = new Map<string, SessionAttention>([[opened, {
      kind: 'task_completed', excerpt: 'Implemented the requested feature.', emittedAt: Date.now(),
    }]]);
    render(null, 6, emptyKeys, attention); await wait(80);
    check(host.querySelector('[data-session-attention="task_completed"]')?.textContent === 'Implemented the requested feature.',
      'background completion did not render its green-dot excerpt');
    props.project = { ...project, label: 'Updated project', sessions: [...project.sessions, { sessionId: 'new-session', title: 'New session', mtime: Date.now() }] };
    render(opened, 7); await wait(100);
    check(host.textContent?.includes('New session') && host.textContent.includes('Updated project'), 'memo boundary suppressed new-session/project publication');
    const header = host.querySelector<HTMLElement>('.project-label'); check(header, 'missing project header');
    const headerControl = header.querySelector<HTMLElement>('[role="button"]'); check(headerControl, 'project header has no keyboard control');
    check(headerControl.tabIndex === 0 && headerControl.getAttribute('aria-expanded') === 'true'
      && !headerControl.querySelector('button'), 'project header control is inaccessible or nests a button');
    const quickSession = header.querySelector<HTMLButtonElement>('button[aria-label="New session"]');
    check(quickSession && !headerControl.contains(quickSession), 'project header is missing a separate accessible quick-session action');
    const quickSessionTarget = props.project;
    quickSession.click(); await wait(40);
    check(quickSessionCount() === 1 && quickSessionProjects.at(-1) === quickSessionTarget,
      'project quick-session action did not emit the exact project once');
    check(headerControl.getAttribute('aria-expanded') === 'true' && host.querySelectorAll('.session-item').length === 2,
      'project quick-session action toggled the project header');
    headerControl.focus(); headerControl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(40);
    check(host.querySelectorAll('.session-item').length === 0 && headerControl.getAttribute('aria-expanded') === 'false', 'Enter did not collapse the project header');
    quickSession.click(); await wait(40);
    check(quickSessionCount() === 2 && quickSessionProjects.at(-1) === quickSessionTarget
      && headerControl.getAttribute('aria-expanded') === 'false' && host.querySelectorAll('.session-item').length === 0,
      'collapsed project quick-session action changed disclosure state or project identity');
    headerControl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(60);
    headerControl.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })); await wait(40);
    check(host.querySelector('.session-context-menu'), 'Shift+F10 did not open the project context menu');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(40);
    header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(60);
    const button = host.querySelector<HTMLButtonElement>('.session-context-menu-item.danger'); check(button, 'missing project deletion menu'); button.click(); await wait(100);
    check(deleted === 'fixture-project', 'stable project callback lost its slug/source');

    projectDeleteBody = { ok: true, deletedSessionIds: ['deleted-session'], remainingSessionIds: ['survivor'], failed: [{ sessionId: 'survivor', error: 'locked' }] };
    const partialProject: Project = { slug: 'partial-project', label: 'Partial project', sessions: [
      { sessionId: 'deleted-session', title: 'Deleted', mtime: 2 }, { sessionId: 'survivor', title: 'Survivor', mtime: 1 },
    ] };
    rowRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalProjectGroup {...props} project={partialProject} pageState={{ ...pageState, indexedSessionCount: 2 }} activeKey="codex:local:partial-project:survivor" />
    </div></NativeViewOcclusionProvider>); await wait(80);
    const partialHeader = host.querySelector<HTMLElement>('.project-label'); check(partialHeader, 'partial project header missing');
    partialHeader.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(40);
    host.querySelector<HTMLButtonElement>('.session-context-menu-item.danger')?.click(); await wait(80);
    const observedRemoval = removalReceipt as { slug: string; deletedSessionIds?: readonly string[]; projectRemoved?: boolean } | null;
    check(observedRemoval?.slug === 'partial-project' && observedRemoval.projectRemoved === false
      && observedRemoval.deletedSessionIds?.join(',') === 'deleted-session', 'partial delete did not preserve the project with an exact deleted-id receipt');
    projectDeleteBody = { ok: true, deletedSessionIds: [], remainingSessionIds: [], failed: [] };

    const syntheticProject: Project = { slug: 'synthetic-project', label: 'Synthetic project', sessions: [
      { sessionId: 'pending:draft', title: 'Pending', mtime: 1, pendingDraftKey: 'draft:pending' } as SidebarSession,
    ] };
    rowRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalProjectGroup {...props} project={syntheticProject} pageState={undefined} activeKey="draft:pending" />
    </div></NativeViewOcclusionProvider>); await wait(80);
    const syntheticHeader = host.querySelector<HTMLElement>('.project-label'); check(syntheticHeader, 'synthetic project header missing');
    syntheticHeader.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(40);
    check(!host.querySelector('.session-context-menu-item.danger') && !host.textContent?.includes('Lock project'), 'synthetic pending project exposed Lock/Delete');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(30);

    const unpagedProject: Project = { slug: 'unpaged-project', label: 'Unpaged project', sessions: [{ sessionId: 'real-session', title: 'Real', mtime: 1 }] };
    rowRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalProjectGroup {...props} project={unpagedProject} pageState={undefined} activeKey={null} />
    </div></NativeViewOcclusionProvider>); await wait(80);
    host.querySelector<HTMLElement>('.project-label')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(40);
    check(host.querySelector('.session-context-menu-item.danger'), 'a project with real rows must stay deletable while its page state is missing');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(30);

    const antigravityProject: Project = { slug: 'agy-project', label: 'Agy project', sessions: [{ sessionId: 'agy-session', title: 'Agy', mtime: 1 }] };
    rowRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalProjectGroup {...props} project={antigravityProject} provider="antigravity" readOnly={() => false}
        pageState={{ ...pageState, indexedSessionCount: 1, projectWritable: true }} activeKey={null} />
    </div></NativeViewOcclusionProvider>); await wait(80);
    const writableAgyHeader = host.querySelector<HTMLElement>('.project-label'); check(writableAgyHeader, 'writable Antigravity header missing');
    writableAgyHeader.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(40);
    const writableAgyActions = [...host.querySelectorAll<HTMLButtonElement>('.session-context-menu-item')].map((button) => button.textContent || '');
    check(writableAgyActions.some((label) => label.includes('Lock project')) && !host.querySelector('.session-context-menu-item.danger'),
      `writable Antigravity project lost Lock or gained Delete: ${writableAgyActions.join('|')}`);
    check(writableAgyActions.some((label) => label.includes('Remove folder from sidebar')), `Antigravity project has no way to leave the sidebar: ${writableAgyActions.join('|')}`);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(30);
    rowRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalProjectGroup {...props} project={antigravityProject} provider="antigravity" readOnly={() => false}
        pageState={{ ...pageState, indexedSessionCount: 1, projectWritable: false }} activeKey={null} />
    </div></NativeViewOcclusionProvider>); await wait(60);
    host.querySelector<HTMLElement>('.project-label')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(40);
    check(!host.textContent?.includes('Lock project'), 'mixed/imported Antigravity project exposed project Lock');
    check(projectActiveKey(project, 'codex', 'local', opened) === opened && projectActiveKey(project, 'codex', 'local', 'codex:local:other:session') === null, 'project selection scope lost own/other-project distinction');
    const draftSession: SidebarSession = { ...project.sessions[0], pendingDraftKey: 'draft:pending' };
    const draftProject: Project = { ...project, sessions: [draftSession] };
    check(projectActiveKey(draftProject, 'codex', 'local', 'draft:pending') === 'draft:pending', 'project selection scope lost pending draft identity');
    const codexReadOnly = localSessionReadOnly('codex');
    check(typeof codexReadOnly === 'function'
      && codexReadOnly({ sessionId: 'ordinary-session' }) === false
      && codexReadOnly({ sessionId: 'appconv:12345678-1234-5123-8123-123456789abc' }) === true
      && localSessionReadOnly('antigravity') === localSessionReadOnly('antigravity'),
    'read-only policy identity is unstable or lost installed-app conversation protection');
    rowRoot.unmount();
    const panelRoot = createRoot(host);
    let otherTitleReads = 0;
    const first: Project = { slug: 'first', label: 'First', derivedLabel: '/workspace/first', sessions: [{ sessionId: 'one', title: 'One', mtime: 1 }] };
    const other: Project = { slug: 'other', label: 'Other', derivedLabel: '/workspace/other', sessions: [{ sessionId: 'two', get title() { otherTitleReads++; return 'Two'; }, mtime: 1 }] };
    const panelProps = { projects: [first, other], emptyText: 'empty', openChat, provider: 'codex' as const,
      onNewSession: newSession, onSessionDeleted: deleteSession, onProjectDirectoryDeleted: remove };
    const panel = (activeKey: string, activeCwd: string | undefined) => panelRoot.render(<NativeViewOcclusionProvider>
      <div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}><LocalPanel {...panelProps} activeKey={activeKey} activeCwd={activeCwd} /></div>
    </NativeViewOcclusionProvider>);
    panel('codex:local:first:one', '/workspace/first'); await wait(250);
    const stableOtherReads = otherTitleReads;
    panel('codex:local:first:another', undefined); await wait(100);
    panel('codex:local:first:one', '/workspace/first'); await wait(100);
    check(otherTitleReads === stableOtherReads, 'unrelated project rendered for another project selection/CWD');
    panel('codex:local:other:two', '/workspace/other'); await wait(100);
    check(otherTitleReads > stableOtherReads && host.querySelector('.session-item.active')?.textContent?.includes('Two'), 'newly selected project did not update');
    check(host.querySelectorAll('.project-label.active-project').length === 1 && host.querySelector('.project-label.active-project')?.textContent?.includes('Other'), 'scoped CWD changed project highlight semantics');
    let projectPinToggle = '';
    const projectPages = new Map([
      ['first', { indexedSessionCount: 1, nextCursor: null, pinned: false, pinRank: null, pinning: false, projectWritable: true, desiredDepth: 5, status: 'idle' as const, error: null }],
      ['other', { indexedSessionCount: 1, nextCursor: 'more-other', pinned: true, pinRank: 0, pinning: false, projectWritable: true, desiredDepth: 5, status: 'idle' as const, error: null }],
    ]);
    panelRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalPanel {...panelProps} activeKey="" pinsEnabled pinsRefreshKey="g1" projectPages={projectPages}
        sessionAttention={new Map([['codex:local:first:older-pin', { kind: 'approval_required' as const, excerpt: 'Permission required', emittedAt: Date.now() }]])}
        onToggleProjectPin={(slug, pinned) => { projectPinToggle = `${slug}:${pinned}`; }} />
    </div></NativeViewOcclusionProvider>); await wait(120);
    const labels = [...host.querySelectorAll<HTMLElement>('.project-label')];
    const projectLabels = labels.filter((label) => label.textContent?.includes('Other') || label.textContent?.includes('First'));
    check(projectLabels[0]?.textContent?.includes('Other') && projectLabels[1]?.textContent?.includes('First'), 'pinned stable partition did not run after project ordering');
    check(host.textContent?.includes('Older pinned'), 'session pin outside the five-row project page did not resolve into Pinned sessions');
    check(host.querySelector('[data-session-attention="approval_required"]')?.textContent === 'Permission required',
      'pinned session did not render permission attention');
    check(host.textContent?.includes('Load more'), 'project pager did not render outside an expanded project');
    projectLabels[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 })); await wait(50);
    const unpin = [...host.querySelectorAll<HTMLButtonElement>('.session-context-menu-item')].find((button) => button.textContent?.includes('Unpin project'));
    check(unpin, 'pinned project menu did not expose Unpin project'); unpin.click();
    check(projectPinToggle === 'other:false', 'project pin menu emitted the wrong identity/state');
    pinnedRefsByProvider.codex = [];
    panelRoot.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 600, overflow: 'auto' }}>
      <LocalPanel {...panelProps} activeKey="" pinsEnabled pinsRefreshKey="g2" projectPages={projectPages} />
    </div></NativeViewOcclusionProvider>); await wait(80);
    check(!host.textContent?.includes('Older pinned'), 'catalog generation refresh retained a server-pruned session pin');
    panelRoot.unmount();
    assertions.push('zero unchanged subscriber commits; serialized session pins; delete cleanup fences stale pin/placement resolvers; accessible/project-safe actions; partial-delete receipt; pinned partition and pager preserve identity');
  } finally {
    root.unmount(); host.remove(); window.fetch = original; window.confirm = originalConfirm; window.alert = originalAlert; window.claudeSessions = originalClaudeSessions;
    if (savedSidebarFolders === null) localStorage.removeItem(sidebarFolderKey); else localStorage.setItem(sidebarFolderKey, savedSidebarFolders);
  }
}
