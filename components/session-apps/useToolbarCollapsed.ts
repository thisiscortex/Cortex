'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const KEY = 'cortex.sessionAppsToolbar.collapsed';
/** Both match the keyframes in sessionApps.module.css. */
const LEAVE_MS = 130;
const ENTER_MS = 240;
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

export type ToolbarMotion = 'leaving' | 'entering' | undefined;

/** One preference for every session: whether the toolbar is folded to the left. */
function useToolbarCollapsed() {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(window.localStorage.getItem(KEY) === '1'); } catch { /* stays open */ }
  }, []);
  const change = useCallback((next: boolean) => {
    setCollapsed(next);
    try { window.localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* this window only */ }
  }, []);
  return [collapsed, change] as const;
}

/**
 * Folding with motion: what is about to go fades out first, then the toolbar
 * glides to its new width while the new content slides in. Only a click animates;
 * restoring the stored preference and switching sessions stay still.
 */
export function useToolbarFold() {
  const [collapsed, setCollapsed] = useToolbarCollapsed();
  const [motion, setMotion] = useState<ToolbarMotion>(undefined);
  const ref = useRef<HTMLDivElement | null>(null);
  const startWidth = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const swap = useCallback((next: boolean) => {
    // Layout pixels, which the font-scale zoom does not distort.
    startWidth.current = ref.current?.offsetWidth ?? null;
    setMotion('entering');
    setCollapsed(next);
    timer.current = window.setTimeout(() => setMotion(undefined), ENTER_MS);
  }, [setCollapsed]);

  const fold = useCallback((next: boolean) => {
    window.clearTimeout(timer.current);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMotion(undefined);
      setCollapsed(next);
      return;
    }
    if (!next) { swap(false); return; }
    setMotion('leaving');
    timer.current = window.setTimeout(() => swap(true), LEAVE_MS);
  }, [setCollapsed, swap]);

  useLayoutEffect(() => {
    const element = ref.current;
    const from = startWidth.current;
    startWidth.current = null;
    if (!element || from === null) return;
    element.animate(
      [{ width: `${from}px`, overflow: 'hidden' }, { width: `${element.offsetWidth}px`, overflow: 'hidden' }],
      { duration: ENTER_MS, easing: EASE_OUT },
    );
  }, [collapsed]);

  return { collapsed, fold, motion, ref };
}
