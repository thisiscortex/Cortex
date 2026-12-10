'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '@/lib/types';
import type { SessionForkLink } from '@/lib/session-fork/target-store';
import type { SidebarSession } from '../session-workspace/pendingSessionRows';
import { buildForkInfo, EMPTY_FORK_INFO, type ForkInfoMap } from './forkTree';
import { SESSION_FORK_ADOPTED_EVENT, type SessionForkAdoptedDetail } from './targetLinks';

const QUERY_DELAY_MS = 250;
const QUERY_BATCH = 500;
export const SESSION_FORK_RENAME_EVENT = 'cortex:session-fork-renamed';

export function announceSessionForkRename(provider: string, sessionId: string, userRenamed: boolean): void {
  window.dispatchEvent(new CustomEvent(SESSION_FORK_RENAME_EVENT, {
    detail: { provider, sessionId, userRenamed },
  }));
}

/**
 * Fork parents for the listed sessions. Asks the host once per new session id
 * and never polls: a session becomes a fork only at adoption, which arrives as
 * an event, and a row is asked about only once its draft has settled.
 */
export function useSessionForkInfo(provider: string, projects: readonly Project[] | null, enabled: boolean): ForkInfoMap {
  const [links, setLinks] = useState<ReadonlyMap<string, SessionForkLink>>(new Map());
  const queried = useRef(new Set<string>());

  useEffect(() => {
    queried.current = new Set();
    setLinks(new Map());
  }, [provider]);

  useEffect(() => {
    if (!enabled) return;
    const merge = (incoming: readonly SessionForkLink[]) => {
      if (incoming.length) setLinks((current) => new Map([...current, ...incoming.map((link) => [link.childSessionId, link] as const)]));
    };
    const onAdopted = (event: Event) => {
      const { provider: target, link } = (event as CustomEvent<SessionForkAdoptedDetail>).detail;
      if (target === provider) merge([link]);
    };
    window.addEventListener(SESSION_FORK_ADOPTED_EVENT, onAdopted);
    return () => window.removeEventListener(SESSION_FORK_ADOPTED_EVENT, onAdopted);
  }, [enabled, provider]);

  useEffect(() => {
    if (!enabled) return;
    const onRenamed = (event: Event) => {
      const detail = (event as CustomEvent).detail as { provider?: unknown; sessionId?: unknown; userRenamed?: unknown } | undefined;
      if (detail?.provider !== provider || typeof detail.sessionId !== 'string' || typeof detail.userRenamed !== 'boolean') return;
      setLinks((current) => {
        const link = current.get(detail.sessionId as string);
        if (!link || link.userRenamed === detail.userRenamed) return current;
        return new Map(current).set(detail.sessionId as string, { ...link, userRenamed: detail.userRenamed as boolean });
      });
    };
    window.addEventListener(SESSION_FORK_RENAME_EVENT, onRenamed);
    return () => window.removeEventListener(SESSION_FORK_RENAME_EVENT, onRenamed);
  }, [enabled, provider]);

  useEffect(() => {
    if (!enabled || !projects) return;
    const unseen = projects.flatMap((project) => project.sessions as SidebarSession[])
      .filter((session) => !session.pendingDraftKey && !queried.current.has(session.sessionId))
      .map((session) => session.sessionId);
    if (!unseen.length) return;
    const timer = setTimeout(() => {
      for (let start = 0; start < unseen.length; start += QUERY_BATCH) {
        const sessionIds = unseen.slice(start, start + QUERY_BATCH);
        sessionIds.forEach((id) => queried.current.add(id));
        void fetch('/api/session-forks/links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, sessionIds }),
        }).then(async (response) => {
          const body = await response.json().catch(() => null);
          if (!response.ok || !Array.isArray(body?.links) || !body.links.length) return;
          const incoming = body.links as SessionForkLink[];
          setLinks((current) => new Map([...current, ...incoming.map((link) => [link.childSessionId, link] as const)]));
        }).catch(() => {
          // Plain rows are the fallback; the next catalog change asks again.
          sessionIds.forEach((id) => queried.current.delete(id));
        });
      }
    }, QUERY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, projects, provider]);

  const computed = useMemo(() => {
    if (!links.size) return EMPTY_FORK_INFO;
    return buildForkInfo([...links.values()], (projects || []).flatMap((project) => project.sessions), provider);
  }, [links, projects, provider]);

  // Catalog refreshes rebuild the map; keep its identity so memoized project
  // groups rerender only when a fork row actually changed.
  const stable = useRef<{ key: string; info: ForkInfoMap }>({ key: '[]', info: EMPTY_FORK_INFO });
  const key = JSON.stringify([...computed]);
  if (stable.current.key !== key) stable.current = { key, info: computed };
  return stable.current.info;
}
