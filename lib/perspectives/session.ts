import type { EngineKind } from '@/lib/engines/types';
import { assertCanonicalResponseStyleSession } from '@/lib/response-style/session';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { appendPerspectiveSelection, getScopedSessionSettings, setScopedSessionSettings, type SessionSettings, type SessionSettingsIdentity } from '@/lib/session-settings';
import { readPerspective } from './store';
import { perspectiveSupportedForProvider, resolvePerspectiveForTurn } from './resolve';
import type { PerspectiveRef } from './types';
import { migrateBrainHistory, prepareBrainHistory, readBrainHistoryBaseline, readBrainHistoryPage, recoverBrainHistory, sameBrainRef, validateBrainHistoryQuery, withBrainHistoryLock, type BrainHistoryQuery } from './history';

function events(settings: SessionSettings) {
  return settings.perspectiveTimeline;
}

export function readBrainSelection(provider: EngineKind, slug: string, sessionId: string, historyQuery: BrainHistoryQuery = {}) {
  validateBrainHistoryQuery(historyQuery);
  assertCanonicalResponseStyleSession(provider, slug, sessionId);
  const identity = { provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId };
  return withBrainHistoryLock(identity, () => {
    assertCanonicalResponseStyleSession(provider, slug, sessionId);
    recoverBrainHistory(identity);
    migrateBrainHistory(identity);
    return selectionReadback(identity, historyQuery);
  });
}

function selectionReadback(identity: SessionSettingsIdentity, historyQuery: BrainHistoryQuery = {}) {
  const settings = getScopedSessionSettings(identity);
  const resolution = resolvePerspectiveForTurn(identity);
  const baseline = readBrainHistoryBaseline(identity);
  const timeline = [...(baseline?.observedAt ? [{ selectedAt: baseline.observedAt, ref: baseline.ref }] : []), ...events(settings)]
    .sort((left, right) => left.selectedAt - right.selectedAt);
  return {
    ref: settings.perspectiveRef, perspective: resolution.perspective,
    timeline: timeline.map(event => {
      const stored = event.ref ? readPerspective(event.ref.id, event.ref.revision) : null;
      return { selectedAt: event.selectedAt, perspective: stored && stored.manifest.revision === event.ref?.revision ? stored.manifest : null };
    }),
    supported: resolution.supported, reason: resolution.reason,
    history: readBrainHistoryPage(identity, historyQuery),
  };
}

export function setBrainSelection(provider: EngineKind, slug: string, sessionId: string, ref: PerspectiveRef | null) {
  assertCanonicalResponseStyleSession(provider, slug, sessionId);
  const identity = { provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId };
  return withBrainHistoryLock(identity, () => {
    assertCanonicalResponseStyleSession(provider, slug, sessionId);
    recoverBrainHistory(identity);
    migrateBrainHistory(identity);
    const stored = ref ? readPerspective(ref.id) : null;
    if (ref && !stored) throw Object.assign(new Error('Brain not found.'), { status: 404 });
    if (ref && stored?.manifest.revision !== ref.revision) throw Object.assign(new Error('Brain revision is no longer available.'), { status: 409 });
    if (ref && !perspectiveSupportedForProvider(provider)) throw Object.assign(new Error('Brains are currently available for Claude and Codex sessions.'), { status: 409 });
    const settings = getScopedSessionSettings(identity);
    if (sameBrainRef(settings.perspectiveRef, ref)) return { ...selectionReadback(identity), selectionEventId: null };
    const event = prepareBrainHistory(identity, ref);
    setScopedSessionSettings(identity, { ...settings, perspectiveRef: ref, perspectiveTimeline: appendPerspectiveSelection(events(settings), ref, event.selectedAt!) }, event.eventId);
    recoverBrainHistory(identity);
    return { ...selectionReadback(identity), selectionEventId: event.eventId };
  });
}
