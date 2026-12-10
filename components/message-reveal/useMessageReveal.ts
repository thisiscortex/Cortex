'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useAppStore } from '@/lib/stores/app-store';
import {
  findRevealIndex,
  markRevealActivity,
  normalizeRevealText,
  revealTargetMatches,
  type MessageRevealRequest,
} from '@/lib/message-reveal';
import type { ChatMessage } from '@/lib/types';

/** Bound on older-history reads for one request, so a missing message cannot loop forever. */
const MAX_HISTORY_LOADS = 60;
const RETRY_DELAY_MS = 400;
// Paging state (`hasEarlier`, `loadEarlier`) reaches the view a render or two after the first messages.
const PAGING_SETTLE_MS = 800;
// A conversation's popup/tab may still be hidden or laying out when the request lands.
const ROW_WAIT_FRAMES = 240;
const FLASH_MS = 2200;

export type MessageRevealScope =
  | { kind: 'local'; conversationKey: string }
  | { kind: 'web'; source: string; id: string };

interface Input {
  /** Which conversation this view shows; null while none is open. */
  scope: MessageRevealScope | null;
  rootRef: RefObject<HTMLElement | null>;
  messages: readonly ChatMessage[] | null | undefined;
  /** Index of `messages[0]` in the message numbering the rows carry. */
  messageIndexOffset?: number;
  hasEarlier?: boolean;
  loadingEarlier?: boolean;
  loadEarlier?: () => Promise<boolean>;
  /** Stop following the live tail so the view does not snap back. */
  onBeforeReveal?: () => void;
  /** The message never became available; restore the view's normal position. */
  onNotFound?: () => void;
}

/** The row for message `index`: turns are one row, numbered by their first message. */
function rowForMessage(root: HTMLElement, index: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestIndex = -1;
  for (const row of root.querySelectorAll<HTMLElement>('.msg[data-message-index]')) {
    const rowIndex = Number(row.dataset.messageIndex);
    if (Number.isFinite(rowIndex) && rowIndex <= index && rowIndex > bestIndex) {
      best = row;
      bestIndex = rowIndex;
    }
  }
  return best;
}

const BLOCK_SELECTOR = 'p, li, tr, pre, blockquote, h1, h2, h3, h4, h5, h6';

/**
 * The block holding the needle inside a row. An assistant turn merges many
 * messages (and can be thousands of pixels tall), so centring the row would
 * still miss the text; this finds the exact paragraph/table row instead.
 */
function elementForNeedle(row: HTMLElement, needle: string): HTMLElement {
  if (!needle) return row;
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  const owners: Text[] = [];
  let normalized = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.parentElement?.closest('script, style')) continue;
    const piece = normalizeRevealText(text.data);
    for (let i = 0; i < piece.length; i += 1) owners.push(text);
    normalized += piece;
  }
  const at = normalized.indexOf(needle);
  const owner = at >= 0 ? owners[at] : null;
  const parent = owner?.parentElement;
  if (!parent) return row;
  return parent.closest<HTMLElement>(BLOCK_SELECTOR) ?? parent;
}

function flashRow(row: HTMLElement): void {
  row.animate(
    [
      { boxShadow: '0 0 0 2px var(--cortex-warning-strong)', background: 'color-mix(in srgb, var(--cortex-warning-strong) 22%, transparent)' },
      { boxShadow: '0 0 0 2px transparent', background: 'transparent' },
    ],
    { duration: FLASH_MS, easing: 'ease-out' },
  );
}

/**
 * Brings a Global Search match into view: waits until the message is loaded
 * (reading older pages of a paged transcript as needed), scrolls to it
 * smoothly, and flashes it. The request is consumed once, whether or not the
 * message could be found.
 */
export default function useMessageReveal({
  scope,
  rootRef,
  messages,
  messageIndexOffset = 0,
  hasEarlier = false,
  loadingEarlier = false,
  loadEarlier,
  onBeforeReveal,
  onNotFound,
}: Input): boolean {
  const request = useAppStore((state) => state.messageReveal);
  const clearMessageReveal = useAppStore((state) => state.clearMessageReveal);
  const [retryTick, setRetryTick] = useState(0);
  // True once older pages have to be read: the view is covered until the target is in place.
  const [covering, setCovering] = useState(false);
  const coveringRef = useRef(false);
  const stateRef = useRef({ nonce: 0, loads: 0, busy: false, noPagingSince: 0 });
  const latest = useRef({ onBeforeReveal, onNotFound });
  latest.current = { onBeforeReveal, onNotFound };

  const scopeKey = scope ? (scope.kind === 'web' ? `web:${scope.source}:${scope.id}` : `local:${scope.conversationKey}`) : null;

  useEffect(() => {
    if (!request || !scope || !messages || messages.length === 0) return;
    if (!revealTargetMatches(request.target, scope)) return;
    const state = stateRef.current;
    if (state.nonce !== request.nonce) {
      state.nonce = request.nonce;
      state.loads = 0;
      state.busy = false;
      state.noPagingSince = 0;
      coveringRef.current = false;
      setCovering(false);
    }
    const finish = () => {
      latest.current.onNotFound?.();
      clearMessageReveal(request.nonce);
    };

    const index = findRevealIndex(messages, request);
    if (index >= 0) return scrollToMessage(request, index + messageIndexOffset);

    if (state.loads >= MAX_HISTORY_LOADS) {
      finish();
      return;
    }
    if (!hasEarlier || !loadEarlier) {
      // Not paged, or the paging state has not arrived yet: give it a moment
      // before concluding the message is simply not in this conversation.
      const now = Date.now();
      if (!state.noPagingSince) state.noPagingSince = now;
      const waited = now - state.noPagingSince;
      if (waited >= PAGING_SETTLE_MS) {
        finish();
        return;
      }
      const timer = setTimeout(() => setRetryTick((tick) => tick + 1), PAGING_SETTLE_MS - waited);
      return () => clearTimeout(timer);
    }
    state.noPagingSince = 0;
    if (loadingEarlier || state.busy) return;
    state.busy = true;
    state.loads += 1;
    coveringRef.current = true;
    setCovering(true);
    let cancelled = false;
    void loadEarlier()
      .then((loaded) => {
        state.busy = false;
        // A read that yielded nothing may only have lost a race for the request
        // slot; try again shortly rather than giving up on the message.
        if (!cancelled && !loaded) setTimeout(() => setRetryTick((tick) => tick + 1), RETRY_DELAY_MS);
      })
      .catch(() => {
        state.busy = false;
        if (!cancelled) finish();
      });
    return () => { cancelled = true; };

    function scrollToMessage(current: MessageRevealRequest, rowIndex: number): (() => void) | void {
      let frame = 0;
      let raf = 0;
      let cancelled = false;
      const settle = () => {
        if (cancelled) return;
        const root = rootRef.current;
        const row = root ? rowForMessage(root, rowIndex) : null;
        // A hidden popup or tab has rows in the DOM but no layout to scroll.
        if (!row || !root || root.clientHeight === 0 || row.getClientRects().length === 0) {
          frame += 1;
          if (frame > ROW_WAIT_FRAMES) {
            latest.current.onNotFound?.();
            return clearMessageReveal(current.nonce);
          }
          raf = requestAnimationFrame(settle);
          return;
        }
        latest.current.onBeforeReveal?.();
        // Two frames let the conversation's own initial snap to the tail land first.
        raf = requestAnimationFrame(() => {
          raf = requestAnimationFrame(() => {
            if (cancelled) return;
            markRevealActivity();
            const target = elementForNeedle(row, current.needle);
            // Under the cover nobody sees the travel, so jump instead of scrolling past hundreds of rows.
            target.scrollIntoView({ behavior: coveringRef.current ? 'auto' : 'smooth', block: 'center' });
            flashRow(target);
            clearMessageReveal(current.nonce);
          });
        });
      };
      raf = requestAnimationFrame(settle);
      return () => { cancelled = true; cancelAnimationFrame(raf); };
    }
    // `scope` is compared through scopeKey; the rest are the effect's real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, scopeKey, messages, messageIndexOffset, hasEarlier, loadingEarlier, loadEarlier, retryTick, clearMessageReveal, rootRef]);
  return covering && !!request && !!scope && revealTargetMatches(request.target, scope);
}
