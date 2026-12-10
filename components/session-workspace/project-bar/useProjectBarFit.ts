'use client';

// Keeps a project bar on one line in the composer footer: when the bar's full
// content (kicker, badge text, button labels, note) does not fit the width the
// footer row leaves it, the bar switches to compact, which drops that text and
// keeps only icons, the name and a state dot. One line wins over labels.

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Width the full (non-compact) content needs, from the bar's own children. */
function fullContentWidth(bar: HTMLElement): number {
  const style = getComputedStyle(bar);
  const gap = parseFloat(style.columnGap) || 0;
  const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
    + (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
  const children = Array.from(bar.children) as HTMLElement[];
  const visible = children.filter((child) => getComputedStyle(child).display !== 'none');
  const content = visible.reduce((sum, child) => sum + child.scrollWidth, 0);
  return content + padding + gap * Math.max(0, visible.length - 1);
}

/** Width the footer row leaves the bar: the row minus its fixed-size siblings
 *  (the quota) and gaps. Siblings that grow (the folder) only take what is
 *  left, so they do not count. Without a row, the bar's own width. */
function roomInRow(bar: HTMLElement): number {
  const row = bar.parentElement;
  if (!row) return bar.getBoundingClientRect().width;
  const rowStyle = getComputedStyle(row);
  const gap = parseFloat(rowStyle.columnGap) || 0;
  const inner = row.clientWidth - (parseFloat(rowStyle.paddingLeft) || 0) - (parseFloat(rowStyle.paddingRight) || 0);
  let taken = 0;
  let items = 0;
  for (const child of Array.from(row.children) as HTMLElement[]) {
    const style = getComputedStyle(child);
    if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue;
    items += 1;
    if (child === bar || parseFloat(style.flexGrow) > 0) continue;
    taken += child.getBoundingClientRect().width;
  }
  return inner - taken - gap * Math.max(0, items - 1);
}

export function useProjectBarFit(): { ref: RefObject<HTMLElement | null>; compact: boolean } {
  const ref = useRef<HTMLElement | null>(null);
  const [compact, setCompact] = useState(false);
  // The width the full layout needed the last time it was rendered, so the
  // bar can leave compact only once that much room is back.
  const fullWidth = useRef(0);

  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const fit = () => {
      const available = roomInRow(bar);
      if (!compact) {
        fullWidth.current = fullContentWidth(bar);
        if (fullWidth.current > available + 0.5) setCompact(true);
      } else if (fullWidth.current && fullWidth.current <= available + 0.5) {
        setCompact(false);
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    // The row and its siblings too: the quota's width changes with its text.
    const row = bar.parentElement;
    for (const element of row ? [row, ...Array.from(row.children)] : [bar]) observer.observe(element);
    // Labels and states change with the session (Run → Running, Install →
    // Open app): re-measure the full layout when the content changes.
    const mutations = new MutationObserver(() => { if (compact) setCompact(false); else fit(); });
    mutations.observe(bar, { subtree: true, childList: true, characterData: true });
    // A sibling mounting later (the quota) changes the room left.
    const siblings = new MutationObserver(() => {
      for (const child of Array.from(row?.children ?? [])) observer.observe(child);
      fit();
    });
    if (row) siblings.observe(row, { childList: true });
    return () => { observer.disconnect(); mutations.disconnect(); siblings.disconnect(); };
  }, [compact]);

  return { ref, compact };
}
