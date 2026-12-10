import React from 'react';
import { createRoot } from 'react-dom/client';
import { LocalPanel } from '@/components/session-workspace/LocalPanel';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { registerSidebarFolder, moveSidebarSession } from '@/components/session-workspace/hooks/useSidebarFolders';
import { SESSION_DRAG_TYPE, parseSidebarFolderStore } from '@/components/session-workspace/sidebarFolders';
import { useWorkspaceKeyboardShortcuts } from '@/components/session-workspace/hooks/useWorkspaceKeyboardShortcuts';
import { useSidebarDragAutoScroll } from '@/components/session-workspace/hooks/useSidebarDragAutoScroll';
import { installImmediateIntersectionObserver } from './deterministic-intersection-observer';

const wait = (ms = 80) => new Promise(resolve => setTimeout(resolve, ms));
async function waitUntil(predicate: () => boolean, message: string, timeoutMs = 2_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!predicate()) {
    if (performance.now() >= deadline) throw new Error(message);
    await wait(20);
  }
}
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function ShortcutFixture({ session, folder, settings }: { session: () => void; folder: () => void; settings: () => void }) {
  useWorkspaceKeyboardShortcuts({ onToggleSearch() {}, onNewSession: session, onNewFolder: folder, onOpenSettings: settings });
  return <textarea aria-label="shortcut fixture" />;
}

function DragAutoScrollFixture() {
  useSidebarDragAutoScroll();
  return <div id="sidebar-body" style={{ height: 200, overflow: 'auto' }}><div style={{ height: 3000 }} /></div>;
}
async function verifyDragAutoScroll() {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:24px;top:300px;width:280px;height:200px';
  document.body.append(host);
  const root = createRoot(host);
  root.render(<DragAutoScrollFixture />);
  try {
    await waitUntil(() => !!document.getElementById('sidebar-body'), 'auto-scroll fixture did not mount');
    const list = document.getElementById('sidebar-body')!;
    const overAt = (clientY: number, transfer: DataTransfer) => document.body.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: 100, clientY }));
    const session = new DataTransfer(); session.setData(SESSION_DRAG_TYPE, '{}');
    list.scrollTop = 1500;
    overAt(200, session);
    await waitUntil(() => list.scrollTop < 1500, 'a session drag above the list must scroll it up');
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }));
    await wait(40);
    const dropped = list.scrollTop;
    await wait(120);
    check(list.scrollTop === dropped, 'a drop must stop the auto-scroll');
    overAt(600, session);
    await waitUntil(() => list.scrollTop > dropped, 'a session drag below the list must scroll it down');
    window.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    await wait(40);
    const ended = list.scrollTop;
    const file = new DataTransfer(); file.setData('text/plain', 'not a sidebar drag');
    overAt(200, file);
    await wait(120);
    check(list.scrollTop === ended, 'a foreign drag must not scroll the list');
  } finally {
    root.unmount(); host.remove();
  }
}

export async function verifySidebarFolders() {
  await verifyDragAutoScroll();
  const restoreIntersectionObserver = installImmediateIntersectionObserver();
  try {
  const key = 'cortex.sidebar-folders', saved = localStorage.getItem(key);
  const collapsedKey = 'cortex.sidebar-collapsed-projects', savedCollapsed = localStorage.getItem(collapsedKey);
  const previousFetch = window.fetch, previousNative = window.claudeSessions, previousConfirm = window.confirm, previousAlert = window.alert;
  const previousClass = document.documentElement.className, previousStyle = document.documentElement.getAttribute('style');
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:24px;top:24px;width:300px;height:500px;overflow:auto';
  document.body.append(host);
  let root = createRoot(host);
  const opens: Array<{ key: string; url: string }> = [], deletes: string[] = [], pinMoves: Array<[string, string | null]> = [], pinToggles: Array<[string, boolean]> = [];
  let projects = [
    { slug: '-source', label: 'Source', sessions: [{ sessionId: 'move', title: 'Move me', mtime: 20 }, { sessionId: 'keep', title: 'Keep here', mtime: 10 }] },
    { slug: '-target', label: 'Target', sessions: [{ sessionId: 'other', title: 'Already here', mtime: 15 }] },
  ];
  let pins: Array<{ slug: string; sessionId: string }> = [];
  let resolveVisible = true;
  const resolveRequests: unknown[] = [];
  let pageStates: Map<string, import('@/components/session-workspace/hooks/useSessionCatalog').ProjectPagingState> | undefined;
  let catalogRevision = 'initial';
  window.fetch = async (input, init) => {
    if (String(input).includes('/api/session-catalog/resolve')) {
      resolveRequests.push(JSON.parse(String(init?.body)));
      return Response.json({ rows: resolveVisible ? [{ provider: 'codex', slug: '-source', sessionId: 'move', title: 'Move me', updatedAt: 20, projectLabel: 'Source' }] : [] });
    }
    if (String(input).startsWith('/api/project-tags')) return Response.json({ tags: [], assignments: [] });
    if (String(input).startsWith('/api/projects/-target?')) return Response.json({ cwd: '/fixture/target' });
    if (init?.method === 'DELETE') deletes.push(String(input));
    return Response.json({ pins, policies: [] });
  };
  window.confirm = () => true;
  const alerts: string[] = []; window.alert = value => alerts.push(String(value));
  let nativeAction: ((action: 'new-session' | 'new-folder') => void) | undefined;
  let nativeSettings: (() => void) | undefined;
  Object.defineProperty(window, 'claudeSessions', { configurable: true, writable: true, value: {
    onSessionAction(callback: typeof nativeAction) { nativeAction = callback; return () => { nativeAction = undefined; }; },
    onShowSettings(callback: typeof nativeSettings) { nativeSettings = callback; return () => { nativeSettings = undefined; }; },
  } });
  const renderPanel = async () => {
    root.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 460, overflow: 'auto' }}><LocalPanel projects={projects} provider="codex" source="local"
      activeKey="codex:local:-source:move" openChat={(key, base) => opens.push({ key, url: base.url })}
      emptyText="No sessions" onNewSession={async () => {}} onSessionDeleted={() => {}} onProjectDirectoryDeleted={() => {}}
      pinsEnabled projectPages={pageStates} onToggleProjectPin={(slug, pinned) => pinToggles.push([slug, pinned])} onMoveProjectPin={(slug, before) => pinMoves.push([slug, before])} pinsRefreshKey={catalogRevision} onProjectNameChanged={() => {}} onSessionNameChanged={() => {}} /></div></NativeViewOcclusionProvider>);
    await wait(130);
  };
  const group = (id: string) => host.querySelector<HTMLElement>(`[data-sidebar-folder="${id}"]`)!;
  // Absence checks also cover removal of the whole containing folder.
  const row = (id: string, text: string) => [...(group(id)?.querySelectorAll<HTMLElement>('.session-item') ?? [])].find(item => item.textContent?.includes(text))!;
  const drag = async (from: string, to: string, text: string) => {
    const moving = row(from, text);
    check(moving?.draggable, 'durable session must be draggable');
    const transfer = new DataTransfer();
    moving.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    check(JSON.parse(transfer.getData(SESSION_DRAG_TYPE)).slug === '-source', 'drag must retain canonical source identity');
    const label = group(to).querySelector('.project-label')!;
    label.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    label.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    await wait(120);
  };
  const verifyCollapsedFolders = async () => {
    const slot = document.createElement('span');
    document.body.append(slot);
    const stored = () => (JSON.parse(localStorage.getItem(collapsedKey) || '{}').providers?.codex ?? []) as string[];
    const allGroups = () => [...host.querySelectorAll<HTMLElement>('[data-sidebar-folder]')];
    const isCollapsed = (item: HTMLElement) => item.querySelector('.project-label')!.classList.contains('collapsed');
    const mount = async () => {
      root.render(<NativeViewOcclusionProvider><div id="sidebar-body" style={{ height: 460, overflow: 'auto' }}><LocalPanel projects={projects} provider="codex" source="local"
        activeKey={null} openChat={() => {}} emptyText="No sessions" onNewSession={async () => {}} onSessionDeleted={() => {}} onProjectDirectoryDeleted={() => {}}
        pinsEnabled collapseAllSlot={slot} /></div></NativeViewOcclusionProvider>);
      await wait(130);
    };
    try {
      await mount();
      const button = () => slot.querySelector<HTMLButtonElement>('button')!;
      localStorage.removeItem(collapsedKey);
      window.dispatchEvent(new StorageEvent('storage', { key: collapsedKey })); await wait();
      check(allGroups().length >= 2 && button(), 'the panel must fill the heading slot');
      check(button().title === 'Collapse all folders', 'an open folder must offer Collapse all');
      button().click(); await wait();
      check(allGroups().every(isCollapsed), 'Collapse all must collapse every visible folder');
      check(button().title === 'Expand all folders', 'only collapsed folders must offer Expand all');
      check(stored().length === allGroups().length, 'Collapse all must persist each folder');
      // A fresh mount and a re-read from storage stand in for an app restart.
      root.unmount(); root = createRoot(host);
      window.dispatchEvent(new StorageEvent('storage', { key: collapsedKey }));
      await mount();
      check(allGroups().every(isCollapsed), 'collapsed folders must survive a restart');
      const first = allGroups()[0];
      first.querySelector<HTMLElement>('.project-label')!.click(); await wait();
      check(!isCollapsed(first) && !stored().includes(first.dataset.sidebarFolder!), 'one toggle must persist only that folder');
      check(button().title === 'Collapse all folders', 'one open folder must switch the control back to Collapse all');
      button().click(); await wait(); button().click(); await wait();
      check(!allGroups().some(isCollapsed) && stored().length === 0, 'Expand all must open every folder and clear them from storage');
      const originalSetItem = Storage.prototype.setItem;
      try {
        Storage.prototype.setItem = () => { throw new Error('Storage full'); };
        button().click(); await wait();
        check(allGroups().every(isCollapsed), 'a storage failure must not block collapsing');
      } finally { Storage.prototype.setItem = originalSetItem; }
      button().click(); await wait();
      localStorage.setItem(collapsedKey, '{broken');
      window.dispatchEvent(new StorageEvent('storage', { key: collapsedKey })); await wait();
      check(!allGroups().some(isCollapsed), 'corrupt state must fall back to open folders');
    } finally { slot.remove(); }
  };
  try {
    localStorage.removeItem(key);
    localStorage.removeItem(collapsedKey);
    window.dispatchEvent(new StorageEvent('storage', { key: collapsedKey }));
    let sessions = 0, folders = 0, settings = 0;
    root.render(<ShortcutFixture session={() => { sessions++; }} folder={() => { folders++; }} settings={() => { settings++; }} />);
    await wait();
    const input = host.querySelector('textarea')!;
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ...modifier, bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', shiftKey: true, ...modifier, bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ...modifier, bubbles: true, cancelable: true }));
    }
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, repeat: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, repeat: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ',', bubbles: true, cancelable: true }));
    check(sessions === 2 && folders === 2 && settings === 2, 'Cmd/Ctrl N, Shift N and comma must work in the composer without repeating or taking Alt shortcuts');
    nativeAction?.('new-session'); nativeAction?.('new-folder'); nativeSettings?.();
    check(Number(sessions) === 3 && Number(folders) === 3 && Number(settings) === 3, 'native menu actions must reach their callbacks');
    await renderPanel();
    check(!nativeAction && !nativeSettings, 'unmount must remove native shortcut listeners');
    check(row('-source', 'Move me') && row('-source', 'Keep here'), `source fixture did not mount both sessions before moving: ${JSON.stringify({
      text: host.textContent,
      rows: [...host.querySelectorAll<HTMLElement>('.session-item')].map((item) => ({ text: item.textContent?.trim(), folder: item.closest<HTMLElement>('[data-sidebar-folder]')?.dataset.sidebarFolder })),
      store: localStorage.getItem(key),
    })}`);
    await drag('-source', '-target', 'Move me');
    await waitUntil(
      () => !row('-source', 'Move me') && !!row('-target', 'Move me'),
      'session move did not settle in the destination folder',
    );
    const movedRows = [...host.querySelectorAll<HTMLElement>('[data-sidebar-folder]')].map((folder) => ({
      folder: folder.dataset.sidebarFolder,
      rows: [...folder.querySelectorAll<HTMLElement>('.session-item')].map((item) => item.textContent?.trim()),
    }));
    check(!row('-source', 'Move me') && row('-source', 'Keep here'), `move must affect exactly one sidebar row: ${JSON.stringify(movedRows)}`);
    check(host.querySelectorAll('.project-label.active-project').length === 1, 'only the destination folder should be active after regrouping');
    check(row('-target', 'Move me').classList.contains('active'), 'active identity must survive regrouping');
    row('-target', 'Move me').click();
    check(opens.at(-1)?.key === 'codex:local:-source:move' && opens.at(-1)?.url.includes('/-source/move?'), 'opening a moved session must use its original transcript and resume route');
    root.unmount(); root = createRoot(host); await renderPanel();
    check(row('-target', 'Move me'), 'grouping must survive remount');
    const fake = new DataTransfer(); fake.setData(SESSION_DRAG_TYPE, JSON.stringify({ provider: 'claude', slug: '-source', sessionId: 'move' }));
    group('-source').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: fake }));
    await wait(); check(row('-target', 'Move me'), 'a cross-provider drag must be ignored');
    const originalSetItem = Storage.prototype.setItem;
    try {
      Storage.prototype.setItem = () => { throw new Error('Storage full'); };
      await drag('-target', '-source', 'Move me');
      check(row('-target', 'Move me') && alerts.length === 1, 'failed persistence must preserve the previous group and report the error');
    } finally { Storage.prototype.setItem = originalSetItem; }
    await drag('-target', '-source', 'Move me');
    check(parseSidebarFolderStore(localStorage.getItem(key)).providers.codex?.placements.length === 0, 'moving home must remove the override');
    const folderId = registerSidebarFolder('codex', '/fixture/new-folder'); await wait(120);
    check(group(folderId) && group(folderId).querySelectorAll('.session-item').length === 0, 'new folder must be visible while empty');
    group(folderId).querySelector<HTMLElement>('.project-label')!.click();
    await drag('-source', folderId, 'Move me');
    check(row(folderId, 'Move me')?.getBoundingClientRect().height > 0, 'drop must expand a collapsed empty folder');
    for (const light of [false, true]) for (const scale of [1, 1.08, 1.3]) {
      document.documentElement.classList.toggle('theme-light', light);
      document.documentElement.style.setProperty('--font-scale', String(scale));
      host.style.width = '260px'; await wait(35);
      if (scale === 1.3 && new URLSearchParams(location.search).has('sidebarPreview')) { console.log(`SIDEBAR_FOLDER_PREVIEW:${light ? 'light' : 'dark'}`); await wait(600); }
      const bounds = host.getBoundingClientRect();
      for (const item of host.querySelectorAll<HTMLElement>('.session-item, .project-label')) {
        const rect = item.getBoundingClientRect();
        check(rect.right <= bounds.right + 2, 'folder rows must fit a narrow sidebar at every font scale');
      }
    }
    // A grouped delete must never call the native project-wide delete endpoint.
    group(folderId).querySelector<HTMLElement>('.project-label')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 80 }));
    await wait();
    const remove = [...host.querySelectorAll<HTMLButtonElement>('.session-context-menu-item')].find(button => button.textContent?.includes('Delete all conversations'));
    check(remove, 'grouped folder must retain the visible-session delete action'); remove.click(); await wait();
    check(deletes.length === 1 && deletes[0].includes('/api/session/-source/move?provider=codex'), 'group delete must delete only its visible canonical member');
    check(!group(folderId), 'a folder without a catalog project must go once its rows are deleted');
    const removableFolder = registerSidebarFolder('codex', '/fixture/removable');
    moveSidebarSession('codex', '-source', 'move', removableFolder); await wait();
    group(removableFolder).querySelector<HTMLElement>('.project-label')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 80 }));
    await wait();
    [...host.querySelectorAll<HTMLButtonElement>('.session-context-menu-item')].find(button => button.textContent?.includes('Remove folder from sidebar'))!.click(); await wait();
    check(!group(removableFolder) && row('-source', 'Move me') && deletes.length === 1, 'removing a sidebar folder must restore grouping without deleting provider data');
    const pagedFolder = registerSidebarFolder('codex', '/fixture/paged');
    moveSidebarSession('codex', '-source', 'move', pagedFolder);
    projects = [{ ...projects[0], sessions: projects[0].sessions.filter(session => session.sessionId !== 'move') }, projects[1]];
    pageStates = new Map(projects.map(project => [project.slug, { indexedSessionCount: 2, nextCursor: null, pinned: project.slug === '-target', pinRank: 0,
      pinning: false, projectWritable: true, desiredDepth: 5, status: 'idle', error: null }]));
    await renderPanel(); await wait(180);
    check(row(pagedFolder, 'Move me'), 'a moved session outside its source page must resolve after catalog remount');
    check(JSON.stringify(resolveRequests).includes('move') && projects[0].sessions.length === 1, 'exact placement resolution must not mutate source pages/cursors');
    check(host.querySelector('[data-sidebar-folder]')?.getAttribute('data-sidebar-folder') === '-target', 'native project pin order must remain above custom sidebar groups');
    // A folder replaces its directory's project in the list, so it carries that project's pin.
    const folderMenuItem = async (id: string, label: string) => {
      group(id).querySelector<HTMLElement>('.project-label')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 80 }));
      await wait();
      return [...host.querySelectorAll<HTMLButtonElement>('.session-context-menu-item')].find(button => button.textContent?.includes(label));
    };
    check(!await folderMenuItem(pagedFolder, 'Pin project'), 'a folder without a catalog project has nothing to pin yet');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait();
    const projectsBeforePin = projects, pagesBeforePin = pageStates;
    projects = [...projects, { slug: '-fixture-pinned', label: 'Pinned', sessions: [{ sessionId: 'pinned', title: 'Pinned row', mtime: 5 }] }];
    pageStates = new Map([...pageStates, ['-fixture-pinned', { ...pageStates.get('-source')!, pinned: false, pinRank: null }]]);
    const pinFolder = registerSidebarFolder('codex', '/fixture/pinned');
    await renderPanel();
    const pinItem = await folderMenuItem(pinFolder, 'Pin project');
    check(pinItem, 'a folder over a catalog project must offer Pin project'); pinItem.click(); await wait();
    check(JSON.stringify(pinToggles) === JSON.stringify([['-fixture-pinned', true]]), 'pinning a folder must pin its native project');
    pageStates = new Map([...pageStates, ['-fixture-pinned', { ...pageStates.get('-fixture-pinned')!, pinned: true, pinRank: 0 }], ['-target', { ...pageStates.get('-target')!, pinRank: 1 }]]);
    await renderPanel();
    check(host.querySelector('[data-sidebar-folder]')?.getAttribute('data-sidebar-folder') === pinFolder, 'a pinned folder must sort with the pinned projects');
    const pinDragTransfer = new DataTransfer();
    group('-target').querySelector<HTMLElement>('.project-label')!.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: pinDragTransfer }));
    group(pinFolder).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY: -1000, dataTransfer: pinDragTransfer }));
    await wait();
    check(JSON.stringify(pinMoves.at(-1)) === JSON.stringify(['-target', '-fixture-pinned']), 'reordering around a pinned folder must target its native project');
    pinMoves.length = 0;
    check(await folderMenuItem(pinFolder, 'Unpin project'), 'a pinned folder must offer Unpin project');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait();
    const deletesBeforeFolder = deletes.length;
    const deleteFolder = await folderMenuItem(pinFolder, 'Delete all conversations');
    check(deleteFolder, 'a folder over a catalog project must offer its delete action'); deleteFolder.click(); await wait(180);
    check(deletes.length === deletesBeforeFolder + 1 && deletes.at(-1)!.includes('/api/projects/-fixture-pinned?provider=codex'), 'deleting a folder must delete its whole native project');
    check(!group(pinFolder), 'deleting every conversation must also remove the folder');
    check(parseSidebarFolderStore(localStorage.getItem(key)).providers.codex?.folders.every(folder => folder.id !== pinFolder), 'the removed folder must not stay stored');
    projects = projectsBeforePin; pageStates = pagesBeforePin;
    await renderPanel();
    // A regular project whose rows were all dragged elsewhere is grouped but folderless; it must stay deletable.
    moveSidebarSession('codex', '-source', 'keep', pagedFolder); await renderPanel(); await wait(120);
    check(group('-source') && group('-source').querySelectorAll('.session-item').length === 0, 'fixture: the emptied native project must stay visible');
    const emptiedDelete = await folderMenuItem('-source', 'Delete all conversations');
    check(emptiedDelete, 'an emptied grouped native project must still offer its delete action');
    const deletesBeforeEmptied = deletes.length; emptiedDelete.click(); await wait(180);
    check(deletes.length === deletesBeforeEmptied + 1 && deletes.at(-1)!.includes('/api/projects/-source?provider=codex'), 'deleting an emptied grouped project must delete its native project');
    resolveVisible = false; catalogRevision = 'locked-or-removed'; await renderPanel(); await wait(180);
    check(!row(pagedFolder, 'Move me'), 'catalog visibility generation must invalidate a resolved placement when protected or missing');
    // An older pin is resolved outside its source page before its first move.
    moveSidebarSession('codex', '-source', 'move', '-source');
    pins = [{ slug: '-source', sessionId: 'move' }]; resolveVisible = true;
    catalogRevision = 'older-pin-visible'; await renderPanel(); await wait(180);
    const pinnedRow = [...host.querySelectorAll<HTMLElement>('.session-item')].find(item => !item.closest('[data-sidebar-folder]') && item.textContent?.includes('Move me'));
    check(pinnedRow?.draggable, 'resolved older pinned row must remain draggable');
    const pinTransfer = new DataTransfer();
    pinnedRow.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: pinTransfer }));
    group(pagedFolder).querySelector('.project-label')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: pinTransfer }));
    await wait(220);
    check(row(pagedFolder, 'Move me'), 'a pinned session outside its native page must move through canonical resolved identity');
    // A native target's last own session can be deleted: the moved row must stay there.
    moveSidebarSession('codex', '-source', 'move', '-target');
    await renderPanel(); await wait(180);
    const nativeTarget = parseSidebarFolderStore(localStorage.getItem(key)).providers.codex?.placements.find(item => item.sessionId === 'move');
    check(nativeTarget?.folderCwd === '/fixture/target' && nativeTarget.folderLabel === 'Target', 'a native drop target must remember its name and directory');
    const withTarget = projects;
    projects = projects.filter(project => project.slug !== '-target');
    catalogRevision = 'target-emptied'; await renderPanel(); await wait(180);
    check(row('-target', 'Move me') && group('-target').querySelector('.project-label')?.textContent?.includes('Target'), 'an emptied native target must keep its moved row and header');
    check(!row('-source', 'Move me'), 'an emptied native target must not send its moved row home');
    root.unmount(); root = createRoot(host); await renderPanel(); await wait(180);
    check(row('-target', 'Move me'), 'an emptied native target must keep its moved row after a remount');
    projects = withTarget;
    catalogRevision = 'target-restored'; await renderPanel(); await wait(180);
    // Only pinned headers reorder; a drop on an unpinned folder is refused.
    // The preceding deletion case retired the source and moved Keep here out.
    // Restore that row before the independent two-project reorder scenario.
    moveSidebarSession('codex', '-source', 'keep', '-source');
    const pageFor = (slug: string, rank: number | null) => ({ indexedSessionCount: 2, nextCursor: null, pinned: rank !== null, pinRank: rank, pinning: false, projectWritable: true, desiredDepth: 5, status: 'idle' as const, error: null });
    projects = [...projects, { slug: '-other', label: 'Other', sessions: [{ sessionId: 'third', title: 'Third', mtime: 5 }] }];
    pageStates = new Map([['-target', pageFor('-target', 0)], ['-source', pageFor('-source', 1)], ['-other', pageFor('-other', null)]]);
    await renderPanel();
    const header = (id: string) => group(id).querySelector<HTMLElement>('.project-label')!;
    check(header('-target').draggable && header('-source').draggable, 'pinned project headers must be draggable');
    const dividers = host.querySelectorAll('[role="separator"]');
    check(dividers.length === 1 && dividers[0].previousElementSibling === group('-source'), 'one divider must follow the last pinned folder');
    check(!header('-other').draggable && !header(pagedFolder).draggable, 'unpinned and custom folders must not reorder');
    const dropPin = (from: string, to: string, side: 'top' | 'bottom') => {
      const transfer = new DataTransfer();
      header(from).dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      const bounds = group(to).getBoundingClientRect();
      const clientY = side === 'top' ? bounds.top + 1 : bounds.bottom - 1;
      const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY });
      header(to).dispatchEvent(over);
      header(to).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY }));
      return over.defaultPrevented;
    };
    check(dropPin('-source', '-target', 'top') && JSON.stringify(pinMoves) === '[["-source","-target"]]', 'a drop above a pinned project must move in front of it');
    dropPin('-target', '-source', 'bottom');
    check(JSON.stringify(pinMoves.at(-1)) === '["-target",null]', 'a drop below the last pinned project must move to the end');
    pinMoves.length = 0;
    dropPin('-target', '-source', 'top');
    check(pinMoves.length === 0, 'a drop that keeps the position must not write');
    check(!dropPin('-target', '-other', 'top') && !dropPin('-target', pagedFolder, 'top') && pinMoves.length === 0, 'a pinned project must not drop onto other folders');
    await drag('-source', '-target', 'Keep here');
    check(row('-target', 'Keep here'), 'a pinned header must still accept a dragged session');
    moveSidebarSession('codex', '-source', 'keep', '-source');
    projects = projects.filter(project => project.slug !== '-other');
    pageStates = undefined;
    await renderPanel();
    await verifyCollapsedFolders();
    console.log('Sidebar folder proof: Cmd/Ctrl/native shortcuts, drag/drop, drag auto-scroll outside the list, canonical open/delete, provider isolation, empty/collapsed folders, collapse/expand all, remembered open state, persistence, both themes and font scales.');
  } finally {
    root.unmount(); host.remove(); window.fetch = previousFetch; window.claudeSessions = previousNative; window.confirm = previousConfirm; window.alert = previousAlert;
    if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved);
    if (savedCollapsed === null) localStorage.removeItem(collapsedKey); else localStorage.setItem(collapsedKey, savedCollapsed);
    window.dispatchEvent(new StorageEvent('storage', { key: collapsedKey }));
    document.documentElement.className = previousClass;
    if (previousStyle === null) document.documentElement.removeAttribute('style'); else document.documentElement.setAttribute('style', previousStyle);
  }
  } finally {
    restoreIntersectionObserver();
  }
}
