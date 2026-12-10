'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '@/lib/types';
import { catalogListsPendingRow, type PendingSessionRow } from '../pendingSessionRows';
import type { Provider } from '../types';
import { usePendingTitlePoll, type SettledSessionTitle } from './usePendingTitlePoll';

// A settled row the catalog never lists (for example a filtered project) must
// not linger for the rest of the renderer's life. It also caps how long a
// title skeleton, or a generated title the catalog has not caught up with, stays.
const SETTLED_ROW_TTL_MS = 60_000;

export interface PendingSessionRows {
  readonly rows: readonly PendingSessionRow[];
  /** The user sent a draft's first message. */
  begin(draftKey: string, provider: Provider, title: string): void;
  /** The route published the project the session will belong to. */
  locate(draftKey: string, slug: string, cwd: string | null): void;
  /** The provider reported the durable, resumable session id. */
  identify(draftKey: string, slug: string, sessionId: string): void;
  /**
   * The draft's stream ended or was abandoned. An identified row stays until
   * the catalog lists it; an unidentified one has nothing to open and is
   * dropped — the catalog picks the session up if the provider persists it.
   */
  settle(draftKey: string): void;
  /**
   * The route's `turn` event said whether a generated title is coming. Until
   * then a new row shows the skeleton, so the raw message never flashes first.
   */
  setTitlePending(draftKey: string, pending: boolean): void;
  /**
   * The user renamed the session. Its skeleton and generated-title overlay go
   * at once, so the chosen name is what the row and header show.
   */
  forgetGeneratedTitle(sessionId: string): void;
}

function patch(
  rows: readonly PendingSessionRow[],
  draftKey: string,
  update: (row: PendingSessionRow) => PendingSessionRow | null,
): PendingSessionRow[] {
  let changed = false;
  const next: PendingSessionRow[] = [];
  for (const row of rows) {
    if (row.draftKey !== draftKey) {
      next.push(row);
      continue;
    }
    const updated = update(row);
    if (updated !== row) changed = true;
    if (updated) next.push(updated);
  }
  return changed ? next : rows as PendingSessionRow[];
}

/** Renderer-local sidebar rows for sessions whose first turn is still starting. */
export function usePendingSessionRows(
  projects: Project[] | null,
  /** Asks the catalog to refresh because a generated title just landed. */
  onTitleResolved?: () => void,
): PendingSessionRows {
  const [rows, setRows] = useState<readonly PendingSessionRow[]>([]);
  const onTitleResolvedRef = useRef(onTitleResolved);
  onTitleResolvedRef.current = onTitleResolved;

  const begin = useCallback((draftKey: string, provider: Provider, title: string) => {
    setRows((current) => [
      {
        draftKey,
        provider,
        title,
        startedAt: Date.now(),
        slug: null,
        cwd: null,
        sessionId: null,
        settledAt: null,
        titlePending: true,
        generatedTitle: null,
      },
      ...current.filter((row) => row.draftKey !== draftKey),
    ]);
  }, []);

  const locate = useCallback((draftKey: string, slug: string, cwd: string | null) => {
    setRows((current) => patch(current, draftKey, (row) => (
      row.slug === slug && row.cwd === cwd ? row : { ...row, slug, cwd }
    )));
  }, []);

  const identify = useCallback((draftKey: string, slug: string, sessionId: string) => {
    setRows((current) => patch(current, draftKey, (row) => (
      row.slug === slug && row.sessionId === sessionId ? row : { ...row, slug, sessionId }
    )));
  }, []);

  const settle = useCallback((draftKey: string) => {
    setRows((current) => patch(current, draftKey, (row) => {
      if (!row.sessionId) return null;
      return row.settledAt === null ? { ...row, settledAt: Date.now() } : row;
    }));
  }, []);

  const setTitlePending = useCallback((draftKey: string, pending: boolean) => {
    setRows((current) => patch(current, draftKey, (row) => (row.titlePending === pending ? row : { ...row, titlePending: pending })));
  }, []);

  const forgetGeneratedTitle = useCallback((sessionId: string) => {
    setRows((current) => {
      let changed = false;
      const next = current.map((row) => {
        if (row.sessionId !== sessionId || (!row.titlePending && row.generatedTitle === null)) return row;
        changed = true;
        return { ...row, titlePending: false, generatedTitle: null };
      });
      return changed ? next : current;
    });
  }, []);

  // The generated title replaces the skeleton at once; the row keeps showing it
  // until the catalog, refreshed now, lists the session under that name.
  const resolveTitles = useCallback((settled: readonly SettledSessionTitle[]) => {
    const titles = new Map(settled.map((entry) => [entry.draftKey, entry.title]));
    setRows((current) => {
      let changed = false;
      const next = current.map((row) => {
        if (!titles.has(row.draftKey) || !row.titlePending) return row;
        changed = true;
        return { ...row, titlePending: false, generatedTitle: titles.get(row.draftKey) ?? null };
      });
      return changed ? next : current;
    });
    onTitleResolvedRef.current?.();
  }, []);
  usePendingTitlePoll(rows, resolveTitles);

  // Drop settled rows once the catalog lists them (with their generated title),
  // or after their TTL. A row still waiting on its title stays, so the skeleton
  // survives the listing.
  useEffect(() => {
    const prune = () => setRows((current) => {
      const now = Date.now();
      const next = current.filter((row) => row.settledAt === null
        || (now - row.settledAt < SETTLED_ROW_TTL_MS && (row.titlePending || !catalogListsPendingRow(projects, row))));
      return next.length === current.length ? current : next;
    });
    prune();
    if (!rows.some((row) => row.settledAt !== null)) return undefined;
    const id = window.setInterval(prune, 5_000);
    return () => window.clearInterval(id);
  }, [projects, rows]);

  return useMemo(
    () => ({ rows, begin, locate, identify, settle, setTitlePending, forgetGeneratedTitle }),
    [begin, forgetGeneratedTitle, identify, locate, rows, setTitlePending, settle],
  );
}
