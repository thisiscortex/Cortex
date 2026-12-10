import React, { useCallback, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import { LocalPanel } from '../../components/session-workspace/LocalPanel';
import { useTaskNotificationActivation } from '../../components/session-workspace/hooks/useTaskNotificationActivation';
import type { TaskNotificationSidebarRevealRequest } from '../../components/session-workspace/hooks/useRequestedSessionReveal';
import type { OpenChat } from '../../components/session-workspace/types';
import type { Project, ProjectSession } from '../../lib/types';

const wait = (milliseconds = 0) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function until<T>(read: () => T | null | undefined | false, message: string): Promise<T> {
  const deadline = performance.now() + 3_000;
  while (performance.now() < deadline) {
    const value = read();
    if (value) return value;
    await wait(20);
  }
  throw new Error(message);
}

type GroupedSession = ProjectSession & { originSlug?: string };
type GroupedProject = Project & { sidebarGrouped?: boolean };

function session(sessionId: string, mtime: number, originSlug?: string): GroupedSession {
  return { sessionId, title: sessionId === 'session-target' ? 'Notification target' : sessionId, mtime, originSlug };
}

function projectsWithTarget(targetIndex = 110, targetFirst = false): Project[] {
  const projectOne: Project = {
    slug: 'project-1',
    label: 'Project 1',
    sessions: Array.from({ length: 3 }, (_, index) => session(`project-1-${index}`, 300 - index)),
  };
  const projectTwo: Project = {
    slug: 'project-2',
    label: 'Project 2',
    sessions: Array.from({ length: 3 }, (_, index) => session(`project-2-${index}`, 200 - index)),
  };
  const projectThree: GroupedProject = {
    slug: 'display-project-3',
    label: 'Project 3',
    sidebarGrouped: true,
    sessions: Array.from({ length: 120 }, (_, index) => (
      index === targetIndex
        ? session('session-target', 1_000, 'project-3')
        : session(`project-3-${index}`, 120 - index, 'project-3')
    )),
  };
  return targetFirst ? [projectThree, projectOne, projectTwo] : [projectOne, projectTwo, projectThree];
}

interface OpenReceipt {
  key: string;
  title: string;
  url: string;
  sendUrl?: string;
}

interface FixtureControl {
  opened: OpenReceipt[];
  requests: TaskNotificationSidebarRevealRequest[];
  handled: number[];
  setProjects?: React.Dispatch<React.SetStateAction<Project[] | null>>;
  state?: {
    activeKey: string | null;
    sidebarOpen: boolean;
    tab: 'chat' | 'local';
  };
}

function Fixture({
  control,
  initialProjects,
  initialSidebarOpen = true,
  initialTab = 'local',
}: {
  control: FixtureControl;
  initialProjects: Project[] | null;
  initialSidebarOpen?: boolean;
  initialTab?: 'chat' | 'local';
}) {
  const [projects, setProjects] = useState<Project[] | null>(initialProjects);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const [tab, setTab] = useState<'chat' | 'local'>(initialTab);
  const [revealRequest, setRevealRequest] = useState<TaskNotificationSidebarRevealRequest | null>(null);

  const openChat = useCallback<OpenChat>((key, base) => {
    control.opened.push({ key, title: base.title, url: base.url, sendUrl: base.sendUrl });
    setActiveKey(key);
  }, [control]);
  const requestReveal = useCallback((request: TaskNotificationSidebarRevealRequest) => {
    control.requests.push(request);
    setSidebarOpen(true);
    setTab('local');
    setRevealRequest(request);
  }, [control]);
  const handleReveal = useCallback((id: number) => {
    control.handled.push(id);
    setRevealRequest((current) => current?.id === id ? null : current);
  }, [control]);

  useTaskNotificationActivation(openChat, requestReveal);
  control.setProjects = setProjects;
  control.state = { activeKey, sidebarOpen, tab };

  return (
    <NativeViewOcclusionProvider>
      <button type="button" data-focus-sentinel>Keep keyboard focus</button>
      {sidebarOpen ? (
        <div id="sidebar-body" style={{ height: 150, overflow: 'auto', position: 'relative', width: 280 }}>
          {tab === 'local' ? (
            <LocalPanel
              projects={projects}
              error={null}
              emptyText="Empty"
              activeKey={activeKey}
              openChat={openChat}
              provider="codex"
              onNewSession={async () => {}}
              onSessionDeleted={() => {}}
              onProjectDirectoryDeleted={() => {}}
              notificationRevealRequest={revealRequest}
              onNotificationRevealHandled={handleReveal}
            />
          ) : <div data-chat-tab>Chat tab</div>}
        </div>
      ) : null}
    </NativeViewOcclusionProvider>
  );
}

function projectGroup(host: HTMLElement, label: string): HTMLElement {
  const group = Array.from(host.querySelectorAll<HTMLElement>('.project-group'))
    .find((candidate) => candidate.querySelector('.project-label-text')?.textContent === label);
  check(group, `Missing ${label} group`);
  return group;
}

function projectToggle(group: HTMLElement): HTMLElement {
  const toggle = group.querySelector<HTMLElement>('.project-label [role="button"]');
  check(toggle, 'Project toggle did not mount');
  return toggle;
}

function collapse(group: HTMLElement): void {
  const toggle = projectToggle(group);
  if (toggle.getAttribute('aria-expanded') === 'true') toggle.click();
}

interface MountedFixture {
  host: HTMLElement;
  root: Root;
  control: FixtureControl;
}

async function mountFixture(input: {
  projects: Project[] | null;
  sidebarOpen?: boolean;
  tab?: 'chat' | 'local';
}): Promise<MountedFixture> {
  const host = document.createElement('section');
  document.body.append(host);
  const root = createRoot(host);
  const control: FixtureControl = { opened: [], requests: [], handled: [] };
  root.render(<Fixture
    control={control}
    initialProjects={input.projects}
    initialSidebarOpen={input.sidebarOpen}
    initialTab={input.tab}
  />);
  await wait(80);
  return { host, root, control };
}

function assertNearestAuto(call: { options?: boolean | ScrollIntoViewOptions }, message: string): void {
  const options = call.options;
  check(typeof options === 'object'
    && options.block === 'nearest'
    && options.inline === 'nearest'
    && options.behavior === 'auto', message);
}

export async function verifyNotificationSidebarReveal(): Promise<void> {
  const originalBridge = window.claudeSessions;
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  const savedFolders = localStorage.getItem('cortex.sidebar-folders');
  const listeners = new Set<(value: unknown) => void>();
  const scrollCalls: Array<{ element: Element; options?: boolean | ScrollIntoViewOptions }> = [];
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = 'globals.css';
  document.head.append(style);
  await new Promise<void>((resolve, reject) => {
    style.onload = () => resolve();
    style.onerror = () => reject(new Error('Production sidebar CSS unavailable'));
  });
  localStorage.removeItem('cortex.sidebar-folders');
  Element.prototype.scrollIntoView = function scrollIntoView(options?: boolean | ScrollIntoViewOptions) {
    scrollCalls.push({ element: this, options });
    return originalScrollIntoView.call(this, options as ScrollIntoViewOptions);
  };
  window.claudeSessions = {
    ...originalBridge,
    taskNotifications: {
      ...originalBridge?.taskNotifications,
      onOpenSession: (listener) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
  };
  const emit = (value: unknown) => { for (const listener of listeners) listener(value); };
  const completion = (slug = 'project-3', sessionId = 'session-target') => ({
    activation: { type: 'durable', provider: 'codex', slug, sessionId },
    pendingKind: null,
  });
  const mounted: MountedFixture[] = [];

  try {
    const primary = await mountFixture({ projects: projectsWithTarget() });
    mounted.push(primary);
    await until(() => listeners.size === 1 ? true : null, 'Notification activation listener did not mount');
    const projectTwo = projectGroup(primary.host, 'Project 2');
    const targetProject = projectGroup(primary.host, 'Project 3');
    collapse(projectTwo);
    collapse(targetProject);
    await wait(50);
    check(projectToggle(projectTwo).getAttribute('aria-expanded') === 'false'
      && projectToggle(targetProject).getAttribute('aria-expanded') === 'false', 'Collapsed-project fixture was not ready');
    const sidebar = primary.host.querySelector<HTMLElement>('#sidebar-body');
    const focusSentinel = primary.host.querySelector<HTMLButtonElement>('[data-focus-sentinel]');
    check(sidebar && focusSentinel, 'Primary sidebar fixture did not mount');
    sidebar.scrollTop = 0;
    focusSentinel.focus();
    const primaryCallStart = scrollCalls.length;
    emit(completion());
    const activeRow = await until(
      () => primary.host.querySelector<HTMLElement>('.session-item.active'),
      'Notification target row did not become active',
    );
    await until(() => primary.control.handled.length === 1 ? true : null, 'Reveal request was not handled');
    const receipt = primary.control.opened.at(-1);
    check(receipt?.key === 'codex:local:project-3:session-target', 'Notification opened the wrong sidebar identity');
    check(receipt.url === '/api/session/project-3/session-target?provider=codex'
      && receipt.sendUrl === receipt.url, 'Notification open URL changed');
    check(primary.control.state?.sidebarOpen === true && primary.control.state.tab === 'local', 'Notification did not expose Local history');
    check(projectToggle(targetProject).getAttribute('aria-expanded') === 'true', 'Target project stayed collapsed');
    check(projectToggle(projectTwo).getAttribute('aria-expanded') === 'false', 'Unrelated project expanded');
    check(activeRow.textContent?.includes('Notification target'), 'Wrong session row became active');
    check(primary.host.querySelectorAll('.session-item.active').length === 1, 'More than one project row became active');
    const sidebarBounds = sidebar.getBoundingClientRect();
    const rowBounds = activeRow.getBoundingClientRect();
    check(rowBounds.top >= sidebarBounds.top - 1 && rowBounds.bottom <= sidebarBounds.bottom + 1, 'Target row remains outside sidebar viewport');
    check(sidebar.scrollTop > 0, 'Below-fold target did not move sidebar scrollTop');
    check(document.activeElement === focusSentinel, 'Sidebar reveal stole keyboard focus');
    const primaryScrolls = scrollCalls.slice(primaryCallStart).filter((call) => call.element === activeRow);
    check(primaryScrolls.length === 1, `Reveal scrolled ${primaryScrolls.length} times instead of once`);
    assertNearestAuto(primaryScrolls[0], 'Reveal did not use nearest/auto scrolling');
    await wait(80);
    check(scrollCalls.slice(primaryCallStart).filter((call) => call.element === activeRow).length === 1, 'Handled request scrolled again');
    primary.root.unmount(); primary.host.remove(); mounted.pop(); await wait();

    const visible = await mountFixture({ projects: projectsWithTarget(0, true) });
    mounted.push(visible);
    await until(() => listeners.size === 1 ? true : null, 'Visible-target listener did not mount');
    const visibleSidebar = visible.host.querySelector<HTMLElement>('#sidebar-body');
    check(visibleSidebar, 'Visible-target sidebar missing');
    visibleSidebar.scrollTop = 0;
    const visibleCallStart = scrollCalls.length;
    emit(completion());
    const visibleRow = await until(() => visible.host.querySelector<HTMLElement>('.session-item.active'), 'Visible target did not activate');
    await until(() => visible.control.handled.length === 1 ? true : null, 'Visible reveal was not handled');
    check(visibleSidebar.scrollTop === 0, 'Nearest reveal moved an already-visible target');
    const visibleScrolls = scrollCalls.slice(visibleCallStart).filter((call) => call.element === visibleRow);
    check(visibleScrolls.length === 1, 'Visible target was not revealed exactly once');
    assertNearestAuto(visibleScrolls[0], 'Visible reveal did not preserve nearest/auto options');
    visible.root.unmount(); visible.host.remove(); mounted.pop(); await wait();

    const deferred = await mountFixture({ projects: null, sidebarOpen: false, tab: 'chat' });
    mounted.push(deferred);
    await until(() => listeners.size === 1 ? true : null, 'Deferred-target listener did not mount');
    emit({ ...completion(), pendingKind: 'question' });
    await wait(60);
    check(deferred.control.requests.length === 0 && !deferred.host.querySelector('#sidebar-body'), 'Question activation changed main sidebar state');
    emit(completion());
    await until(() => deferred.host.querySelector('#sidebar-body'), 'Completion did not open the sidebar');
    check(deferred.control.state?.tab === 'local', 'Completion did not select Local history');
    const deferredCallStart = scrollCalls.length;
    deferred.control.setProjects?.(projectsWithTarget());
    const deferredRow = await until(() => deferred.host.querySelector<HTMLElement>('.session-item.active'), 'Deferred catalog target did not mount');
    await until(() => deferred.control.handled.length === 1 ? true : null, 'Deferred reveal was not handled');
    check(scrollCalls.slice(deferredCallStart).filter((call) => call.element === deferredRow).length === 1, 'Deferred target did not reveal exactly once');
    deferred.root.unmount(); deferred.host.remove(); mounted.pop(); await wait();

    const latest = await mountFixture({ projects: projectsWithTarget() });
    mounted.push(latest);
    await until(() => listeners.size === 1 ? true : null, 'Latest-request listener did not mount');
    const latestProjectTwo = projectGroup(latest.host, 'Project 2');
    const latestProjectThree = projectGroup(latest.host, 'Project 3');
    collapse(latestProjectTwo); collapse(latestProjectThree); await wait(40);
    const latestCallStart = scrollCalls.length;
    emit(completion('missing-project', 'missing-session'));
    emit(completion('project-2', 'project-2-0'));
    emit(completion());
    const latestRow = await until(() => latest.host.querySelector<HTMLElement>('.session-item.active'), 'Latest notification target did not activate');
    await until(() => latest.control.handled.length === 1 ? true : null, 'Latest reveal was not handled');
    check(latestRow.textContent?.includes('Notification target'), 'Stale notification won the reveal race');
    check(projectToggle(latestProjectTwo).getAttribute('aria-expanded') === 'false'
      && projectToggle(latestProjectThree).getAttribute('aria-expanded') === 'true', 'Latest request expanded the wrong project');
    const latestScrolls = scrollCalls.slice(latestCallStart).filter((call) => call.element.classList.contains('session-item'));
    check(latestScrolls.length === 1 && latestScrolls[0].element === latestRow, 'Missing or stale request scrolled a sidebar row');
    latest.control.setProjects?.([...projectsWithTarget(), {
      slug: 'missing-project', label: 'Late missing project', sessions: [session('missing-session', 1)],
    }]);
    await wait(100);
    check(scrollCalls.slice(latestCallStart).filter((call) => call.element.classList.contains('session-item')).length === 1,
      'Superseded missing request caused a late snap-back');
  } finally {
    for (const fixture of mounted.reverse()) {
      fixture.root.unmount();
      fixture.host.remove();
    }
    window.claudeSessions = originalBridge;
    Element.prototype.scrollIntoView = originalScrollIntoView;
    if (savedFolders === null) localStorage.removeItem('cortex.sidebar-folders');
    else localStorage.setItem('cortex.sidebar-folders', savedFolders);
    style.remove();
  }
}
