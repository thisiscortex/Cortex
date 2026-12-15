'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useSyncExternalStore } from 'react';
import { OPEN_SESSION_EVENT, parseTaskNotificationIdentity } from '../session-workspace/hooks/useTaskNotificationActivation';
import { BrainBuildPopup } from './BrainBuildPopup';
import { isActiveBrainBuild } from './BrainBuildProgress';
import {
  getBrainBuildNotifications, getServerBrainBuildNotifications, publishBrainBuilds,
  requestBrainManagerOpen, stopBrainBuildPolling, subscribeBrainBuildNotifications,
} from './brainBuildNotifications';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';

type ObservedBuild = BrainBuildSnapshot & { ownerUrl?: string; statusError?: string | null };

export function BrainBuildObserver() {
  const ui = useTranslations('interfaceLabels');
  const scopes = useSyncExternalStore(subscribeBrainBuildNotifications, getBrainBuildNotifications, getServerBrainBuildNotifications);
  useEffect(() => {
    const controller = new AbortController();
    const pending = new Set<string>();
    const poll = () => {
      if (document.visibilityState === 'hidden') return;
      for (const scope of getBrainBuildNotifications()) {
        if (scope.observed || scope.pollStopped || pending.has(scope.url) || !scope.operations.some(operation => isActiveBrainBuild(operation) && ['youtube', 'youtube-video'].includes(operation.inputKind || ''))) continue;
        pending.add(scope.url);
        void (async () => {
          try {
            const response = await fetch(scope.url, { cache: 'no-store', signal: controller.signal });
            const body = await response.json().catch(() => ({}));
            // A newer start/read/owner transition wins over this in-flight response.
            if (controller.signal.aborted || getBrainBuildNotifications().find(current => current.url === scope.url) !== scope) return;
            if (response.status === 403 || response.status === 404) {
              stopBrainBuildPolling(scope.url, 'Brain build status is unavailable for this session.');
              return;
            }
            if (!response.ok || !Array.isArray(body.operations)) throw new Error('Could not read Brain build status.');
            const missing = scope.operations.filter(operation => isActiveBrainBuild(operation) && !body.operations.some((row: BrainBuildSnapshot) => row.jobId === operation.jobId));
            if (missing.length) {
              publishBrainBuilds(scope.url, [...body.operations, ...missing], 'Brain build is no longer available.');
              stopBrainBuildPolling(scope.url, 'Brain build is no longer available.');
              return;
            }
            publishBrainBuilds(scope.url, body.operations);
          } catch {
            if (!controller.signal.aborted && getBrainBuildNotifications().find(current => current.url === scope.url) === scope) {
              publishBrainBuilds(scope.url, scope.operations, 'Could not read Brain build status.');
            }
          } finally { pending.delete(scope.url); }
        })();
      }
    };
    const unsubscribe = subscribeBrainBuildNotifications(poll);
    const timer = window.setInterval(poll, 1000);
    document.addEventListener('visibilitychange', poll);
    poll();
    return () => { controller.abort(); unsubscribe(); window.clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, []);

  const operations: ObservedBuild[] = scopes.filter(scope => !scope.managerOpen).flatMap(scope => scope.operations.map(operation => ({ ...operation, ownerUrl: scope.url, statusError: scope.statusError })));
  const open = (operation: ObservedBuild) => {
    if (!operation?.ownerUrl) return;
    const url = new URL(operation.ownerUrl, window.location.origin);
    const match = /^\/api\/session\/([^/]+)\/([^/]+)\/perspective\/builds$/.exec(url.pathname);
    if (!match) return;
    let identity;
    try { identity = parseTaskNotificationIdentity({ provider: url.searchParams.get('provider'), slug: decodeURIComponent(match[1]), sessionId: decodeURIComponent(match[2]) }); } catch { return; }
    if (!identity) return;
    requestBrainManagerOpen(operation.ownerUrl);
    window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: { ...identity, title: operation.name || ui('brainBuild') } }));
  };
  return <BrainBuildPopup operations={operations} scopeKey="global" managerOpen={false} onOpen={open} />;
}
