'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { PerspectiveSummary } from '@/lib/perspectives/types';
import { PerspectiveAvatarProvider } from './PerspectiveAvatarContext';
import { PerspectiveManager } from './PerspectiveManager';
import { PerspectivePicker } from './PerspectivePicker';
import { perspectiveAvatarUrl } from './PerspectiveMark';
import { perspectiveAtTurn } from './avatarTimeline';
import { usePerspectiveState, type PerspectiveTarget } from './usePerspectiveState';
import type { ChatMessage } from '@/lib/types';
import { liveTurnTailSnapshot, subscribeLiveTurnTail } from '@/lib/live-turn-tail';
import { brainHistoryPlacement, brainTailBoundary, messageTime } from './brainHistoryPlacement';
import { useBrainHistory } from './useBrainHistory';
import { consumeBrainManagerOpen, setBrainManagerOpen, subscribeBrainBuildNotifications } from './brainBuildNotifications';

export function PerspectiveController({ target, busy, children, messages = [], conversationKey = null, hasEarlier = false, historyEnabled = false }: {
  target: PerspectiveTarget | null; busy: boolean; children: ReactNode; messages?: ChatMessage[] | null;
  conversationKey?: string | null; hasEarlier?: boolean; historyEnabled?: boolean;
}) {
  const state = usePerspectiveState(target);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const buildsUrl = target ? `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}/perspective/builds?provider=${encodeURIComponent(target.provider)}` : null;
  useEffect(() => { setAnchor(null); setManagerOpen(false); }, [buildsUrl]);
  useEffect(() => {
    if (!buildsUrl) return;
    const openRequested = () => { if (consumeBrainManagerOpen(buildsUrl)) { setAnchor(null); setManagerOpen(true); } };
    const unsubscribe = subscribeBrainBuildNotifications(openRequested);
    openRequested();
    return unsubscribe;
  }, [buildsUrl]);
  useEffect(() => {
    if (!buildsUrl) return;
    setBrainManagerOpen(buildsUrl, managerOpen);
    return () => setBrainManagerOpen(buildsUrl, false);
  }, [buildsUrl, managerOpen]);
  const closePicker = useCallback(() => setAnchor(null), []);
  const earliest = hasEarlier ? (messages || []).map(message => messageTime(message.timestamp)).find(time => time !== null) ?? 0 : 0;
  const history = useBrainHistory(historyEnabled ? target : null, earliest);
  const subscribe = useCallback((listener: () => void) => subscribeLiveTurnTail(conversationKey, listener), [conversationKey]);
  const getBoundary = useCallback(() => brainTailBoundary(liveTurnTailSnapshot(conversationKey).messages), [conversationKey]);
  const boundary = useSyncExternalStore(subscribe, getBoundary, () => '[false]');
  const placements = useMemo(() => {
    const tail = liveTurnTailSnapshot(conversationKey).messages;
    const main = messages || [];
    const combined = brainHistoryPlacement([...main, ...tail], history.events, hasEarlier);
    const mainRows = new Map<number, typeof history.events>();
    const tailRows = new Map<number, typeof history.events>();
    for (const [index, events] of combined) {
      if (tail.length && index >= main.length) tailRows.set(index === main.length + tail.length ? -1 : index - main.length, events);
      else mainRows.set(index === main.length ? -1 : index, events);
    }
    return { history: mainRows, tail: tailRows };
  }, [messages, history.events, hasEarlier, conversationKey, boundary]);
  const selectFromPicker = useCallback(async (perspective: PerspectiveSummary | null) => {
    closePicker();
    try {
      await state.select(perspective ? { id: perspective.id, revision: perspective.revision } : null);
      await history.refresh();
    } catch {
      // Selection errors remain visible in the picker; failed saves create no success row.
    }
  }, [closePicker, state.select, history.refresh]);
  const context = useMemo(() => target ? {
    history: placements,
    historyError: history.error,
    active: !!state.active,
    avatarUrl: perspectiveAvatarUrl(state.active),
    appearanceAt: (turnStartedAt: string | number) => {
      const perspective = perspectiveAtTurn(state.timeline, turnStartedAt);
      return { active: !!perspective, avatarUrl: perspectiveAvatarUrl(perspective) };
    },
    open: (element: HTMLElement) => {
      void state.refresh().catch(() => undefined);
      setAnchor(element.getBoundingClientRect());
    },
  } : null, [state.active, state.refresh, state.timeline, target, placements, history.error]);

  return (
    <PerspectiveAvatarProvider value={context}>
      {children}
      {anchor && target && (
        <PerspectivePicker
          anchor={anchor}
          active={state.active}
          busy={busy}
          error={state.error}
          loading={state.loading}
          perspectives={state.pinnedPerspectives}
          saving={state.saving}
          onClose={closePicker}
          onManage={() => { closePicker(); setManagerOpen(true); }}
          onSelect={(perspective) => { void selectFromPicker(perspective); }}
        />
      )}
      {managerOpen && target && (
        <PerspectiveManager
          active={state.active}
          perspectives={state.perspectives}
          libraryView={state.libraryView}
          pinnedIds={state.pinnedIds}
          saving={state.saving}
          loading={state.loading}
          buildOperations={state.buildOperations}
          buildPending={state.buildPending}
          buildStatusError={state.buildStatusError}
          onCancelBuild={state.cancelBuild}
          stateError={state.error}
          onBuild={state.build}
          onClose={() => setManagerOpen(false)}
          onDelete={state.remove}
          onScanYoutube={state.scanYoutube}
          onResolveYoutube={state.resolveYoutube}
          onSelect={async (perspective) => { await state.select(perspective ? { id: perspective.id, revision: perspective.revision } : null); await history.refresh(); }}
          onReorderPinned={state.reorderPinned}
          onTogglePin={state.togglePin}
          onUpdateAvatar={state.updateAvatar}
          onViewChange={state.setLibraryView}
          onEditorChanged={state.refresh}
          onEditorRebuild={state.rebuild}
        />
      )}
    </PerspectiveAvatarProvider>
  );
}
