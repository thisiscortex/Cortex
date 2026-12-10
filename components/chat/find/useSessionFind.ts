'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { findTextRanges } from './findTextRanges';

const MATCH_HIGHLIGHT = 'cortex-session-find';
const ACTIVE_HIGHLIGHT = 'cortex-session-find-active';
/** Streaming rewrites the tail many times a second; re-scan at most this often. */
const RESCAN_MS = 250;

type HighlightRegistry = Map<string, unknown>;
type HighlightCtor = new (...ranges: Range[]) => unknown;

function highlightApi(): { registry: HighlightRegistry; Highlight: HighlightCtor } | null {
  const registry = (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
  const Highlight = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  return registry && Highlight ? { registry, Highlight } : null;
}

function paint(ranges: Range[], active: number) {
  const api = highlightApi();
  if (!api) return;
  api.registry.set(MATCH_HIGHLIGHT, new api.Highlight(...ranges));
  if (ranges[active]) api.registry.set(ACTIVE_HIGHLIGHT, new api.Highlight(ranges[active]));
  else api.registry.delete(ACTIVE_HIGHLIGHT);
}

function clearPaint() {
  const api = highlightApi();
  api?.registry.delete(MATCH_HIGHLIGHT);
  api?.registry.delete(ACTIVE_HIGHLIGHT);
}

const isVisible = (element: HTMLElement) => element.isConnected && element.getClientRects().length > 0;

/**
 * Find-in-session over the transcript already rendered in `bodyRef` (loaded
 * history plus the live tail). Cmd/Ctrl+F opens it while the transcript is on
 * screen; Cmd/Ctrl+Shift+F is left to the global search.
 */
export function useSessionFind({ bodyRef, enabled, conversationKey, onReveal }: {
  bodyRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  conversationKey?: string | null;
  /** Called before the find bar scrolls to a match (stop following the live tail). */
  onReveal?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [total, setTotal] = useState(0);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const rangesRef = useRef<Range[]>([]);
  const activeRef = useRef(-1);
  const onRevealRef = useRef(onReveal);
  onRevealRef.current = onReveal;

  const reveal = useCallback((range: Range | undefined) => {
    const body = bodyRef.current;
    if (!body || !range) return;
    const rect = range.getBoundingClientRect();
    const bounds = body.getBoundingClientRect();
    if (rect.top >= bounds.top + 8 && rect.bottom <= bounds.bottom - 8) return;
    onRevealRef.current?.();
    body.scrollTop += rect.top - bounds.top - body.clientHeight / 3;
  }, [bodyRef]);

  const select = useCallback((index: number, scroll: boolean) => {
    activeRef.current = index;
    setActive(index);
    paint(rangesRef.current, index);
    if (scroll) reveal(rangesRef.current[index]);
  }, [reveal]);

  /** Re-scan the DOM; `jump` picks the first match at/after the viewport and scrolls to it. */
  const scan = useCallback((text: string, jump: boolean) => {
    const body = bodyRef.current;
    const ranges = body && text.trim() ? findTextRanges(body, text) : [];
    const previous = rangesRef.current[activeRef.current];
    rangesRef.current = ranges;
    setTotal(ranges.length);
    if (!ranges.length) {
      activeRef.current = -1;
      setActive(-1);
      clearPaint();
      return;
    }
    let index: number;
    if (jump || !previous) {
      const top = body!.getBoundingClientRect().top;
      index = ranges.findIndex((range) => range.getBoundingClientRect().bottom >= top);
      if (index < 0) index = ranges.length - 1;
    } else {
      // Keep the reader on the same match while streamed text re-renders.
      index = ranges.findIndex((range) => range.compareBoundaryPoints(Range.START_TO_START, previous) >= 0);
      if (index < 0) index = ranges.length - 1;
    }
    select(index, jump);
  }, [bodyRef, select]);

  const step = useCallback((delta: 1 | -1) => {
    const count = rangesRef.current.length;
    if (!count) return;
    select((activeRef.current + delta + count) % count, true);
  }, [select]);

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    rangesRef.current = [];
    activeRef.current = -1;
    setActive(-1);
    setTotal(0);
    clearPaint();
  }, []);

  /** Open (or refocus) the find bar, as Cmd/Ctrl+F and the header button do. */
  const show = useCallback(() => {
    setOpen(true);
    focusInput();
  }, [focusInput]);

  const changeQuery = useCallback((text: string) => {
    setQuery(text);
    scan(text, true);
  }, [scan]);

  // Capture phase so the workspace's global-search shortcut never sees it.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      // A file viewer owns Find while its modal has focus.
      if ((document.activeElement as Element | null)?.closest('[data-file-viewer]')) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'f' && !event.shiftKey) {
        const body = bodyRef.current;
        if (!body || !isVisible(body)) return;
        event.preventDefault();
        event.stopPropagation();
        show();
      } else if (key === 'g' && open) {
        event.preventDefault();
        event.stopPropagation();
        step(event.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [bodyRef, enabled, open, show, step]);

  // Streaming, history prepends and expanded disclosures change the text.
  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body || !query.trim()) return;
    scan(query, false);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        scan(query, false);
      }, RESCAN_MS);
    });
    observer.observe(body, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [bodyRef, conversationKey, open, query, scan]);

  useEffect(() => {
    if (!enabled && open) close();
  }, [close, enabled, open]);

  useEffect(() => clearPaint, []);

  return { open, query, total, active, inputRef, show, changeQuery, next: () => step(1), previous: () => step(-1), close };
}

export type SessionFind = ReturnType<typeof useSessionFind>;
