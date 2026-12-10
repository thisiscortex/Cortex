import type { EngineKind } from './engines/types';
import type { FileTargetLocation } from './file-viewer/types';

export type SessionWorkbenchOwner = {
  key: string;
  provider?: EngineKind;
  slug?: string;
  sessionId?: string;
  cwd?: string;
};

type TabBase = { id: string; ownerKey: string; title: string };

export type SessionWorkbenchTab =
  | (TabBase & { kind: 'new-tab' })
  | (TabBase & { kind: 'browser'; pageId?: string; url?: string })
  | (TabBase & { kind: 'terminal'; terminalId?: string })
  | (TabBase & { kind: 'file'; target: FileTargetLocation })
  | (TabBase & { kind: 'side-chat' })
  | (TabBase & { kind: 'mobile-emulator' })
  | (TabBase & { kind: 'changes' })
  | (TabBase & { kind: 'more-tools' });

export type SessionWorkbenchTabInput =
  | { id?: string; kind: 'new-tab'; title: string }
  | { id?: string; kind: 'browser'; title: string; pageId?: string; url?: string }
  | { id?: string; kind: 'terminal'; title: string; terminalId?: string }
  | { id?: string; kind: 'file'; title: string; target: FileTargetLocation }
  | { id?: string; kind: 'side-chat'; title: string }
  | { id?: string; kind: 'mobile-emulator'; title: string }
  | { id?: string; kind: 'changes'; title: string }
  | { id?: string; kind: 'more-tools'; title: string };

export interface SessionWorkbenchState {
  tabs: readonly SessionWorkbenchTab[];
  activeTabId: string | null;
}

const EMPTY: SessionWorkbenchState = Object.freeze({ tabs: Object.freeze([]), activeTabId: null });
const workspaces = new Map<string, SessionWorkbenchState>();
const ownerAliases = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
let sequence = 0;
let currentOwnerKey = '';

export function browserWorkspaceOwnerForSessionWorkbench(ownerKey: string): string {
  return ownerKey;
}

function browserWorkspaceOwnerAlias(ownerKey: string): string {
  if (!ownerKey.startsWith('session:')) return ownerKey;
  const separator = ownerKey.indexOf(':', 'session:'.length);
  return separator >= 0 ? `session:${ownerKey.slice(separator + 1)}` : ownerKey;
}

export function setCurrentSessionWorkbenchOwner(ownerKey: string): void {
  currentOwnerKey = ownerKey;
  if (!ownerKey) return;
  rememberOwnerAlias(browserWorkspaceOwnerAlias(ownerKey), ownerKey);
}

export function currentSessionWorkbenchOwner(): string {
  return currentOwnerKey;
}

export function currentBrowserWorkspaceOwner(): string {
  return browserWorkspaceOwnerForSessionWorkbench(currentOwnerKey);
}

export function resolveSessionWorkbenchOwner(ownerKey: string): string {
  const owners = ownerAliases.get(ownerKey);
  return owners?.size === 1 ? owners.values().next().value || ownerKey : ownerKey;
}

function rememberOwnerAlias(alias: string, ownerKey: string): void {
  const owners = ownerAliases.get(alias) || new Set<string>();
  owners.add(ownerKey);
  ownerAliases.set(alias, owners);
}

function forgetOwnerAliases(ownerKey: string): void {
  for (const [alias, owners] of ownerAliases) {
    owners.delete(ownerKey);
    if (!owners.size) ownerAliases.delete(alias);
  }
}

export function getSessionWorkbench(ownerKey: string): SessionWorkbenchState {
  return ownerKey ? workspaces.get(ownerKey) ?? EMPTY : EMPTY;
}

export function subscribeSessionWorkbench(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openSessionWorkbenchTab(
  ownerKey: string,
  input: SessionWorkbenchTabInput,
  options: { replaceTabId?: string } = {},
): SessionWorkbenchTab | null {
  if (!ownerKey) return null;
  const current = getSessionWorkbench(ownerKey);
  const duplicate = current.tabs.find((tab) => equivalentTab(tab, input));
  if (duplicate) {
    let focused = duplicate;
    let tabs = current.tabs;
    if (duplicate.kind === 'file' && input.kind === 'file') {
      focused = { ...duplicate, title: input.title, target: input.target };
      tabs = current.tabs.map((tab) => tab.id === duplicate.id ? focused : tab);
    }
    if (options.replaceTabId && options.replaceTabId !== duplicate.id) {
      commit(ownerKey, {
        tabs: tabs.filter((tab) => tab.id !== options.replaceTabId),
        activeTabId: duplicate.id,
      });
    } else if (tabs !== current.tabs || current.activeTabId !== duplicate.id) {
      commit(ownerKey, { tabs, activeTabId: duplicate.id });
    }
    return focused;
  }

  const tab = { ...input, id: input.id || nextId(input.kind), ownerKey } as SessionWorkbenchTab;
  const replaceIndex = options.replaceTabId
    ? current.tabs.findIndex((candidate) => candidate.id === options.replaceTabId)
    : -1;
  const tabs = [...current.tabs];
  if (replaceIndex >= 0) tabs.splice(replaceIndex, 1, tab);
  else tabs.push(tab);
  commit(ownerKey, { tabs, activeTabId: tab.id });
  return tab;
}

export function activateSessionWorkbenchTab(ownerKey: string, tabId: string): void {
  const current = getSessionWorkbench(ownerKey);
  if (current.activeTabId === tabId || !current.tabs.some((tab) => tab.id === tabId)) return;
  commit(ownerKey, { ...current, activeTabId: tabId });
}

export function closeSessionWorkbenchTab(ownerKey: string, tabId: string): SessionWorkbenchTab | null {
  const current = getSessionWorkbench(ownerKey);
  const index = current.tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return null;
  const closed = current.tabs[index];
  const tabs = current.tabs.filter((tab) => tab.id !== tabId);
  if (!tabs.length) {
    workspaces.delete(ownerKey);
    publish();
    return closed;
  }
  const activeTabId = current.activeTabId === tabId
    ? tabs[Math.min(index, tabs.length - 1)].id
    : current.activeTabId;
  commit(ownerKey, { tabs, activeTabId });
  return closed;
}

export function rekeySessionWorkbench(fromOwnerKey: string, toOwnerKey: string): void {
  if (!fromOwnerKey || !toOwnerKey || fromOwnerKey === toOwnerKey) return;
  const source = workspaces.get(fromOwnerKey);
  if (!source) return;
  const target = workspaces.get(toOwnerKey) ?? EMPTY;
  const remapped = source.tabs.map((tab) => ({ ...tab, ownerKey: toOwnerKey }));
  const merged = [...target.tabs];
  let adoptedActiveId: string | null = null;
  for (const tab of remapped) {
    const duplicate = merged.find((candidate) => equivalentTab(candidate, tab));
    if (duplicate) {
      if (tab.id === source.activeTabId) adoptedActiveId = duplicate.id;
    } else {
      merged.push(tab);
      if (tab.id === source.activeTabId) adoptedActiveId = tab.id;
    }
  }
  workspaces.delete(fromOwnerKey);
  forgetOwnerAliases(fromOwnerKey);
  rememberOwnerAlias(browserWorkspaceOwnerAlias(toOwnerKey), toOwnerKey);
  if (currentOwnerKey === fromOwnerKey) currentOwnerKey = toOwnerKey;
  commit(toOwnerKey, {
    tabs: merged,
    activeTabId: adoptedActiveId ?? target.activeTabId ?? merged[0]?.id ?? null,
  });
}

export function clearSessionWorkbench(ownerKey: string): readonly SessionWorkbenchTab[] {
  const current = workspaces.get(ownerKey);
  if (!current) {
    forgetOwnerAliases(ownerKey);
    if (currentOwnerKey === ownerKey) currentOwnerKey = '';
    return EMPTY.tabs;
  }
  workspaces.delete(ownerKey);
  forgetOwnerAliases(ownerKey);
  if (currentOwnerKey === ownerKey) currentOwnerKey = '';
  publish();
  return current.tabs;
}

function commit(ownerKey: string, state: SessionWorkbenchState): void {
  workspaces.set(ownerKey, Object.freeze({
    tabs: Object.freeze([...state.tabs]),
    activeTabId: state.activeTabId,
  }));
  publish();
}

function publish(): void {
  for (const listener of listeners) listener();
}

function nextId(kind: SessionWorkbenchTab['kind']): string {
  sequence += 1;
  return `${kind}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

function equivalentTab(left: SessionWorkbenchTab, right: SessionWorkbenchTabInput | SessionWorkbenchTab): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'new-tab' || left.kind === 'side-chat' || left.kind === 'mobile-emulator' || left.kind === 'changes' || left.kind === 'more-tools') return true;
  if (left.kind === 'browser' && right.kind === 'browser') return true;
  if (left.kind === 'terminal' && right.kind === 'terminal') return true;
  if (left.kind === 'file' && right.kind === 'file') {
    return left.target.path === right.target.path
      && left.target.line === right.target.line
      && left.target.column === right.target.column;
  }
  return false;
}
