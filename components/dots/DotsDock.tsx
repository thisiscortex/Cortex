'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DotSummary } from '@/lib/dots/types';
import DotsPanel from './DotsPanel';
import { onDotPanelOpen } from './dotsEvents';
import { useShowDotsBubble } from './dotsPreferences';
import { useDotsState } from './useDotsState';

const CLOSE_ANIMATION_MS = 160;

interface DotsDockProps {
  /** Another floating surface owns the corner (side chat, Builder). */
  covered: boolean;
  /** Called when the dot panel opens, so the host can close what shares its corner. */
  onOpen: () => void;
  /** Places the available dot inside the existing side-chat launcher. */
  renderLauncher: (dot: DotsLauncherData | null) => ReactNode;
}

export interface DotsLauncherData {
  dot: DotSummary;
  unread: number;
  working: boolean;
  onOpen: () => void;
  onHide: () => void;
}

/**
 * ChatGPT Dots in the workspace: contributes an item to the side-chat launcher
 * and owns its messenger panel. Accounts without a dot keep the normal launcher.
 */
export default function DotsDock({ covered, onOpen, renderLauncher }: DotsDockProps) {
  const [openDotId, setOpenDotId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [selectedDotId, setSelectedDotId] = useState<string | null>(null);
  // "ChatGPT app is closed" stays dismissed for this launch.
  const [appHintDismissed, setAppHintDismissed] = useState(false);
  const [showBubble, setShowBubble] = useShowDotsBubble();
  const closeTimer = useRef<number | null>(null);
  const panelVisible = !!openDotId && !covered && !closing;
  const state = useDotsState({ openDotId, panelVisible });
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const dot = state.dots.find((candidate) => candidate.id === (openDotId ?? selectedDotId)) ?? state.dots[0] ?? null;

  const open = useCallback((dotId?: string) => {
    if (closeTimer.current !== null) { window.clearTimeout(closeTimer.current); closeTimer.current = null; }
    setClosing(false);
    const target = dotId ?? selectedDotId ?? state.dots[0]?.id ?? null;
    if (!target) return;
    setSelectedDotId(target);
    setOpenDotId(target);
    state.clearArrival();
    onOpenRef.current();
  }, [selectedDotId, state]);

  const close = useCallback(() => {
    if (!openDotId) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setOpenDotId(null); return; }
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setClosing(false);
      setOpenDotId(null);
    }, CLOSE_ANIMATION_MS);
  }, [openDotId]);

  // Notification clicks (toast or native) land here.
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => onDotPanelOpen((dotId) => openRef.current(dotId)), []);

  // The side chat or Builder took the corner: step aside instead of stacking.
  useEffect(() => {
    if (covered && openDotId) { setOpenDotId(null); setClosing(false); }
  }, [covered, openDotId]);

  useEffect(() => () => { if (closeTimer.current !== null) window.clearTimeout(closeTimer.current); }, []);

  if (state.availability !== 'ready' || !dot) return renderLauncher(null);

  if (openDotId && !covered) {
    return (
      <DotsPanel
        dot={dot}
        dots={state.dots}
        messages={state.messagesFor(dot.id)}
        awaiting={state.awaitingReply(dot.id)}
        runningActivity={state.runningActivity(dot.id)}
        chatgptApp={state.chatgptApp}
        appHintDismissed={appHintDismissed}
        onDismissAppHint={() => setAppHintDismissed(true)}
        offline={!!state.error}
        closing={closing}
        earlierState={state.earlierState(dot.id)}
        unreadCount={state.unreadCount}
        onSelectDot={(dotId) => { setSelectedDotId(dotId); setOpenDotId(dotId); }}
        onSend={(text) => state.send(dot.id, text)}
        onRetry={state.retry}
        onDiscard={state.discard}
        onLoadEarlier={() => void state.loadEarlier(dot.id)}
        onClose={close}
      />
    );
  }

  // Hidden in Settings: no launcher item, but notification clicks above still open the panel.
  if (covered || !showBubble) return renderLauncher(null);
  const arrival = state.arrival && state.dots.some((d) => d.id === state.arrival!.dotId) ? state.arrival : null;
  const launcherDot = arrival ? state.dots.find((d) => d.id === arrival.dotId) ?? dot : dot;
  const unread = state.dots.reduce((sum, d) => sum + state.unreadCount(d.id), 0);
  return renderLauncher({
    dot: launcherDot,
    unread,
    working: state.dots.some((d) => state.awaitingReply(d.id) || !!state.runningActivity(d.id)),
    onOpen: () => open(launcherDot.id),
    onHide: () => setShowBubble(false),
  });
}
