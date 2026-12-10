'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';

export const PROJECT_SESSION_ROW_HEIGHT = 50;
const OVERSCAN_ROWS = 8;
const MAX_WINDOW_ROWS = 96;

/** Keeps large project histories DOM-bounded while project headers stay mounted. */
export function useProjectSessionWindow(input: {
  readonly count: number;
  readonly collapsed: boolean;
  readonly pinnedIndexes: readonly number[];
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // Keep the SSR/client first render identical and mount rows only after the
  // real sidebar viewport is known. Per-project caps alone are insufficient:
  // many small projects can otherwise mount thousands of rows in aggregate.
  const [nearViewport, setNearViewport] = useState(false);
  const [range, setRange] = useState({ start: 0, end: Math.min(input.count, MAX_WINDOW_ROWS) });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || input.collapsed) return;
    if (typeof IntersectionObserver !== 'function') {
      setNearViewport(true);
      return;
    }
    const root = list.closest('#sidebar-body');
    const observer = new IntersectionObserver(
      ([entry]) => setNearViewport(entry?.isIntersecting === true),
      { root, rootMargin: '600px 0px' },
    );
    observer.observe(list);
    return () => observer.disconnect();
  }, [input.collapsed, input.count]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || input.collapsed || !nearViewport) return;
    const root = list.closest<HTMLElement>('#sidebar-body');
    if (!root) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const rootRect = root.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const visibleTop = Math.max(0, rootRect.top - listRect.top);
      const visibleBottom = Math.max(visibleTop, Math.min(listRect.height, rootRect.bottom - listRect.top));
      let start = Math.max(0, Math.floor(visibleTop / PROJECT_SESSION_ROW_HEIGHT) - OVERSCAN_ROWS);
      let end = Math.min(input.count, Math.ceil(visibleBottom / PROJECT_SESSION_ROW_HEIGHT) + OVERSCAN_ROWS);
      if (end - start > MAX_WINDOW_ROWS) {
        const center = Math.floor((start + end) / 2);
        start = Math.max(0, Math.min(input.count - MAX_WINDOW_ROWS, center - Math.floor(MAX_WINDOW_ROWS / 2)));
        end = Math.min(input.count, start + MAX_WINDOW_ROWS);
      }
      setRange((current) => current.start === start && current.end === end ? current : { start, end });
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(update);
    };
    update();
    root.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      root.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [input.collapsed, input.count, nearViewport]);

  const indexes = useMemo(() => {
    if (input.collapsed || input.count === 0) return [];
    const values = !nearViewport
      ? []
      : input.count <= MAX_WINDOW_ROWS
        ? Array.from({ length: input.count }, (_, index) => index)
        : Array.from({ length: Math.max(0, range.end - range.start) }, (_, index) => range.start + index);
    for (const index of input.pinnedIndexes) {
      if (index >= 0 && index < input.count && !values.includes(index)) values.push(index);
    }
    return values.sort((left, right) => left - right);
  }, [input.collapsed, input.count, input.pinnedIndexes, nearViewport, range.end, range.start]);

  return {
    listRef,
    indexes,
    rowHeight: PROJECT_SESSION_ROW_HEIGHT,
    totalHeight: input.collapsed ? 0 : input.count * PROJECT_SESSION_ROW_HEIGHT,
  };
}
