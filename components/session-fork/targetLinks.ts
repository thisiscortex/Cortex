'use client';

import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { isSessionForkOmissionSummary } from '@/lib/session-fork/types';
import type { SessionForkLink } from '@/lib/session-fork/target-store';
import type { ForkLineageUi } from '../session-workspace/types';
import { providerLabel } from '../session-workspace/providerInfo';
import type { PreparedForkDraft } from './ForkSessionDialog';
import { readForkLineageTail } from './useForkLineagePaging';

const STORAGE_KEY = 'cortex.session-fork-targets.v1';
const PREPARED_STORAGE_KEY = 'cortex.session-fork-prepared.v1';
const MAX_LINKS = 128;
const MAX_PREPARED = 16;
// Recovery protects a draft across a renderer relaunch; an abandoned draft
// must not reopen on every launch for weeks.
const PREPARED_RECOVERY_MS = 24 * 60 * 60 * 1000;
export const SESSION_FORK_ADOPTED_EVENT = 'cortex:session-fork-adopted';

export interface SessionForkAdoptedDetail {
  readonly provider: EngineKind;
  readonly link: SessionForkLink;
}

interface StoredForkTargetLink {
  readonly forkId: string;
  readonly target: { readonly provider: EngineKind; readonly sessionId: string; readonly slug: string; readonly cwd: string };
  readonly source: PreparedForkDraft['source'];
  readonly inheritedMessageCount: number;
  readonly updatedAt: number;
}

interface StoredPreparedForkDraft {
  readonly forkId: string;
  readonly provider: EngineKind;
  readonly source: PreparedForkDraft['source'];
  readonly inheritedMessageCount: number;
  readonly updatedAt: number;
}

export type PreparedForkRecovery =
  | { readonly state: 'ready_draft'; readonly draft: PreparedForkDraft }
  | { readonly state: 'reconciliation_required'; readonly forkId: string }
  | { readonly state: 'adopted'; readonly draft: PreparedForkDraft; readonly target: StoredForkTargetLink['target'] };

function linkKey(provider: EngineKind, sessionId: string): string {
  return `${provider}\0${sessionId}`;
}

function readLinks(): Record<string, StoredForkTargetLink> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, StoredForkTargetLink> : {};
  } catch {
    return {};
  }
}

function readPrepared(): Record<string, StoredPreparedForkDraft> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREPARED_STORAGE_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, StoredPreparedForkDraft> : {};
  } catch {
    return {};
  }
}

function validStoredPrepared(value: unknown): value is StoredPreparedForkDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const draft = value as StoredPreparedForkDraft;
  return /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(draft.forkId)
    && ENGINE_KINDS.includes(draft.provider)
    && Number.isSafeInteger(draft.inheritedMessageCount) && draft.inheritedMessageCount >= 0
    && Number.isFinite(draft.updatedAt)
    && !!draft.source && ENGINE_KINDS.includes(draft.source.provider)
    && [draft.source.slug, draft.source.sessionId, draft.source.title].every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 512);
}

export function savePreparedForkDraft(draft: PreparedForkDraft): void {
  const prepared = readPrepared();
  prepared[draft.forkId] = {
    forkId: draft.forkId,
    provider: draft.provider,
    source: draft.source,
    inheritedMessageCount: draft.inheritedMessageCount,
    updatedAt: Date.now(),
  };
  const retained = Object.fromEntries(Object.entries(prepared)
    .filter(([, value]) => validStoredPrepared(value))
    .sort(([, left], [, right]) => right.updatedAt - left.updatedAt)
    .slice(0, MAX_PREPARED));
  localStorage.setItem(PREPARED_STORAGE_KEY, JSON.stringify(retained));
}

/** Forget an unsent draft so relaunch recovery stops reopening it. */
export function removePreparedForkDraft(forkId: string): void {
  const prepared = readPrepared();
  if (!(forkId in prepared)) return;
  delete prepared[forkId];
  localStorage.setItem(PREPARED_STORAGE_KEY, JSON.stringify(prepared));
}

/** Whether this renderer already knows the session is a fork, without asking the host. */
export function hasForkTargetLink(provider: EngineKind, sessionId: string): boolean {
  return linkKey(provider, sessionId) in readLinks();
}

export function saveForkTargetLink(draft: PreparedForkDraft, target: StoredForkTargetLink['target']): void {
  const links = readLinks();
  links[linkKey(target.provider, target.sessionId)] = {
    forkId: draft.forkId,
    target,
    source: draft.source,
    inheritedMessageCount: draft.inheritedMessageCount,
    updatedAt: Date.now(),
  };
  const retained = Object.fromEntries(Object.entries(links)
    .sort(([, left], [, right]) => Number(right?.updatedAt || 0) - Number(left?.updatedAt || 0))
    .slice(0, MAX_LINKS));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(retained));
  removePreparedForkDraft(draft.forkId);
  // The host receipt is written before this runs, but the sidebar only asks the
  // host about settled rows; this nests the fork during its first turn.
  window.dispatchEvent(new CustomEvent<SessionForkAdoptedDetail>(SESSION_FORK_ADOPTED_EVENT, {
    detail: {
      provider: target.provider,
      link: {
        forkId: draft.forkId,
        childSessionId: target.sessionId,
        parentProvider: draft.source.provider,
        parentSlug: draft.source.slug,
        parentSessionId: draft.source.sessionId,
        createdAt: Date.now(),
      },
    },
  }));
}

/** Revalidate the newest renderer hint against durable host state. Capabilities,
 * cwd and inherited bodies are never persisted in localStorage. */
export async function restoreLatestPreparedForkDraft(fetcher: typeof fetch = fetch): Promise<PreparedForkRecovery | null> {
  const cutoff = Date.now() - PREPARED_RECOVERY_MS;
  for (const [forkId, value] of Object.entries(readPrepared())) {
    if (!validStoredPrepared(value) || value.updatedAt < cutoff) removePreparedForkDraft(forkId);
  }
  const stored = Object.values(readPrepared()).filter(validStoredPrepared).sort((left, right) => right.updatedAt - left.updatedAt)[0];
  if (!stored) return null;
  try {
    const statusResponse = await fetcher(`/api/session-forks/${encodeURIComponent(stored.forkId)}`, { cache: 'no-store' });
    const status = await statusResponse.json().catch(() => null);
    if (!statusResponse.ok || !status?.source || !ENGINE_KINDS.includes(status.source.provider)
      || !['ready_draft', 'reconciliation_required', 'adopted'].includes(status.state)
      || typeof status.cwd !== 'string' || !status.cwd
      || typeof status.source.slug !== 'string' || typeof status.source.sessionId !== 'string') return null;
    if (status.state === 'reconciliation_required') return { state: 'reconciliation_required', forkId: stored.forkId };
    const count = Number(status.messageCount);
    if (!Number.isSafeInteger(count) || count < 0) return null;
    const history = await readForkLineageTail(stored.forkId, count, fetcher);
    const source = {
      provider: status.source.provider as EngineKind,
      slug: status.source.slug,
      sessionId: status.source.sessionId,
      title: stored.source.title,
    };
    const base = {
      forkId: stored.forkId,
      forkRequestId: `fork-request-${crypto.randomUUID()}`,
      provider: stored.provider,
      cwd: status.cwd,
      inheritedMessages: history.messages,
      inheritedMessageCount: count,
      earlierCursor: history.earlierCursor,
      sourceTitle: stored.source.title,
      source,
      ...(isSessionForkOmissionSummary(status.omissions) ? { omissions: status.omissions } : {}),
    };
    if (status.state === 'adopted') {
      const target = status.target;
      if (!target || target.provider !== stored.provider || typeof target.sessionId !== 'string'
        || typeof target.slug !== 'string' || typeof target.cwd !== 'string') return null;
      const draft: PreparedForkDraft = { ...base, capability: '' };
      saveForkTargetLink(draft, target);
      return { state: 'adopted', draft, target };
    }
    const capabilityResponse = await fetcher(`/api/session-forks/${encodeURIComponent(stored.forkId)}/first-send-capability`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: stored.provider }),
    });
    const capability = await capabilityResponse.json().catch(() => null);
    if (!capabilityResponse.ok || typeof capability?.capability !== 'string') return null;
    return { state: 'ready_draft', draft: { ...base, capability: capability.capability } };
  } catch {
    // Keep the bounded hint for a later relaunch when the host is temporarily unavailable.
    return null;
  }
}

export async function restoreForkTargetLineage(input: {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly fetcher?: typeof fetch;
}): Promise<ForkLineageUi | null> {
  const links = readLinks();
  const key = linkKey(input.provider, input.sessionId);
  const link = links[key];
  const fetcher = input.fetcher || fetch;
  let forkId = link?.forkId;
  if (!forkId) {
    // The renderer link lives in per-origin storage; a fork made from another
    // origin or profile is still recorded host-side.
    try {
      const lookup = await fetcher(`/api/session-forks/by-target?provider=${encodeURIComponent(input.provider)}&sessionId=${encodeURIComponent(input.sessionId)}`, { cache: 'no-store' });
      const found = await lookup.json().catch(() => null);
      if (!lookup.ok || typeof found?.forkId !== 'string') return null;
      forkId = found.forkId as string;
    } catch {
      return null;
    }
  }
  try {
    const statusResponse = await fetcher(`/api/session-forks/${encodeURIComponent(forkId)}`, { cache: 'no-store' });
    const status = await statusResponse.json().catch(() => null);
    if (!statusResponse.ok || status?.state !== 'adopted'
      || status?.target?.provider !== input.provider || status?.target?.sessionId !== input.sessionId) throw new Error('stale fork target link');
    if (!status?.source || !ENGINE_KINDS.includes(status.source.provider) || typeof status.source.slug !== 'string' || typeof status.source.sessionId !== 'string') {
      throw new Error('invalid fork source identity');
    }
    const count = Number(status.messageCount);
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid inherited count');
    const history = await readForkLineageTail(forkId, count, fetcher);
    return {
      forkId,
      source: {
        provider: status.source.provider,
        slug: status.source.slug,
        sessionId: status.source.sessionId,
        title: link?.source.title || `${providerLabel(status.source.provider)} parent conversation`,
      },
      inheritedMessages: history.messages,
      inheritedMessageCount: count,
      earlierCursor: history.earlierCursor,
      ...(isSessionForkOmissionSummary(status.omissions) ? { omissions: status.omissions } : {}),
    };
  } catch {
    if (link) {
      delete links[key];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(links));
    }
    return null;
  }
}
