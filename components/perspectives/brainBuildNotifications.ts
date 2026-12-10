'use client';

import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';

export interface BrainBuildScope {
  url: string;
  operations: BrainBuildSnapshot[];
  statusError: string | null;
  managerOpen: boolean;
  pollStopped: boolean;
  observed: boolean;
}

const scopes = new Map<string, BrainBuildScope>();
const listeners = new Set<() => void>();
const pendingManagers = new Set<string>();
const observers = new Map<string, number>();
const EMPTY: readonly BrainBuildScope[] = [];
let snapshot: readonly BrainBuildScope[] = EMPTY;
const active = (operation: BrainBuildSnapshot) => operation.status === 'queued' || operation.status === 'running';

function emit() {
  while (scopes.size > 100) {
    const discard = [...scopes.values()].find(scope => !scope.managerOpen && !scope.operations.some(active)) ?? scopes.values().next().value;
    if (!discard) break;
    scopes.delete(discard.url);
    pendingManagers.delete(discard.url);
    observers.delete(discard.url);
  }
  snapshot = [...scopes.values()];
  for (const listener of listeners) listener();
}

export function subscribeBrainBuildNotifications(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const getBrainBuildNotifications = () => snapshot;
export const getServerBrainBuildNotifications = () => EMPTY;

export function publishBrainBuilds(url: string, operations: BrainBuildSnapshot[], statusError: string | null = null) {
  const previous = scopes.get(url);
  const builds = operations.filter(operation => operation.inputKind === 'youtube' || operation.inputKind === 'youtube-video');
  scopes.set(url, { url, operations: builds, statusError, managerOpen: previous?.managerOpen ?? false, pollStopped: statusError ? previous?.pollStopped ?? false : false, observed: (observers.get(url) ?? 0) > 0 });
  emit();
}

export function stopBrainBuildPolling(url: string, statusError: string) {
  const previous = scopes.get(url);
  if (!previous) return;
  scopes.set(url, { ...previous, statusError, pollStopped: true });
  emit();
}

export function setBrainManagerOpen(url: string, managerOpen: boolean) {
  const previous = scopes.get(url);
  if (previous?.managerOpen === managerOpen || !previous && !managerOpen) return;
  scopes.set(url, { url, operations: [], statusError: null, pollStopped: false, observed: (observers.get(url) ?? 0) > 0, ...previous, managerOpen });
  emit();
}

/** Active session hooks own their poll; the global observer takes over on unmount. */
export function setBrainBuildScopeObserved(url: string, observed: boolean) {
  const count = Math.max(0, (observers.get(url) ?? 0) + (observed ? 1 : -1));
  if (count) observers.set(url, count); else observers.delete(url);
  const previous = scopes.get(url);
  scopes.set(url, { url, operations: [], statusError: null, managerOpen: false, pollStopped: false, ...previous, observed: count > 0 });
  emit();
}

export function requestBrainManagerOpen(url: string) {
  pendingManagers.add(url);
  emit();
}

export function consumeBrainManagerOpen(url: string) {
  return pendingManagers.delete(url);
}
