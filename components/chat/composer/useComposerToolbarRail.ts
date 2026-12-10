'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Wrappers whose menus open above the composer toolbar. Inside the rail these
 * wrappers are `position: static`, so their absolutely positioned menus take
 * `.composer-toolbar` (outside the scroll rail) as their containing block and
 * are not clipped by the rail's horizontal overflow. This hook then restores
 * the horizontal anchor that the static wrapper gave up.
 */
export const COMPOSER_POPOVER_ROOT_SELECTOR = [
  '.composer-popover-root',
  '.plus-menu-root',
  '.permission-picker',
  '.agent-chat-local-picker',
  '.action-macro-control',
].join(',');

const POPOVER_SELECTOR = ':scope > [role="menu"], :scope > [role="dialog"]';
const GUTTER = 8;

/**
 * Keeps the composer toolbar a single horizontally scrolling row:
 * - sets `data-compact` (icon-only tools) whenever the labelled tools overflow,
 * - exposes `data-scroll-start` / `data-scroll-end` and the rail edges on the
 *   toolbar for its edge fades,
 * - maps a vertical wheel onto horizontal scrolling while the rail overflows,
 * - anchors each open popover above its own trigger, clamped to the chat column.
 */
export function useComposerToolbarRail(railRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const rail = railRef.current;
    const toolbar = rail?.parentElement;
    if (!rail || !toolbar) return;

    // DOMRects include Chromium's CSS zoom; positioned styles/offsetWidth do not.
    const scale = () => toolbar.offsetWidth ? toolbar.getBoundingClientRect().width / toolbar.offsetWidth : 1;

    const updateEdges = () => {
      const max = rail.scrollWidth - rail.clientWidth;
      toolbar.dataset.scrollStart = rail.scrollLeft > 1 ? 'true' : 'false';
      toolbar.dataset.scrollEnd = max - rail.scrollLeft > 1 ? 'true' : 'false';
      const toolbarRect = toolbar.getBoundingClientRect();
      const railRect = rail.getBoundingClientRect();
      const zoom = scale();
      toolbar.style.setProperty('--rail-start', `${(railRect.left - toolbarRect.left) / zoom}px`);
      toolbar.style.setProperty('--rail-end', `${(railRect.right - toolbarRect.left) / zoom}px`);
    };

    // Menus stay inside the chat column: beside the sidebar or browser dock a
    // viewport clamp would still let a wide menu slide under that panel.
    const bounds = (toolbarLeft: number, zoom: number) => {
      const column = (toolbar.closest('#chat-input') ?? document.documentElement).getBoundingClientRect();
      const left = (Math.max(column.left, 0) - toolbarLeft) / zoom + GUTTER;
      const right = (Math.min(column.right, window.innerWidth) - toolbarLeft) / zoom - GUTTER;
      return { left, right: Math.max(right, left) };
    };

    const anchorPopovers = () => {
      const toolbarRect = toolbar.getBoundingClientRect();
      const zoom = scale();
      const area = bounds(toolbarRect.left, zoom);
      for (const root of rail.querySelectorAll<HTMLElement>(COMPOSER_POPOVER_ROOT_SELECTOR)) {
        const popover = root.querySelector<HTMLElement>(POPOVER_SELECTOR);
        if (!popover) continue;
        popover.style.maxWidth = `${Math.round(area.right - area.left)}px`;
        const rootRect = root.getBoundingClientRect();
        const width = popover.offsetWidth;
        const maxLeft = Math.max(area.left, area.right - width);
        const left = Math.min(Math.max((rootRect.left - toolbarRect.left) / zoom, area.left), maxLeft);
        popover.style.left = `${left}px`;
        popover.style.right = 'auto';
      }
    };

    // Labelled tools collapse to icons as soon as they stop fitting, at any
    // width. The natural (labelled) width is measured with compact mode lifted
    // for one synchronous layout, so there is no flash and no feedback loop.
    const updateCompact = () => {
      if (!rail.clientWidth) return;
      toolbar.dataset.compact = 'false';
      const fits = rail.scrollWidth <= rail.clientWidth + 1;
      toolbar.dataset.compact = fits ? 'false' : 'true';
    };

    const refresh = () => { updateEdges(); anchorPopovers(); };
    const relayout = () => { updateCompact(); refresh(); };

    // Only a dominant vertical wheel is redirected, so trackpad horizontal
    // swipes and scrolling inside an open menu keep their native behaviour.
    const onWheel = (event: WheelEvent) => {
      if (rail.scrollWidth <= rail.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if ((event.target as Element | null)?.closest?.('[role="menu"], [role="dialog"]')) return;
      event.preventDefault();
      rail.scrollLeft += event.deltaY;
    };

    // Menus mount and unmount as the user opens them; anchor before paint.
    const mutations = new MutationObserver(relayout);
    mutations.observe(rail, { childList: true, subtree: true });
    const resize = new ResizeObserver(relayout);
    resize.observe(rail);
    resize.observe(toolbar);

    rail.addEventListener('scroll', refresh, { passive: true });
    rail.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', relayout);
    relayout();

    return () => {
      mutations.disconnect();
      resize.disconnect();
      rail.removeEventListener('scroll', refresh);
      rail.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', relayout);
    };
  }, [railRef]);
}
