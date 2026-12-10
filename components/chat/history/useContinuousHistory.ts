'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/types';

/**
 * How far above the end the reader can drift and still follow the live tail.
 * A nudge, trackpad bounce or layout clamp inside this band keeps following;
 * only scrolling further up leaves the tail.
 */
const TAIL_FOLLOW_THRESHOLD_PX = 80;
/** A wheel/touch/key scroll counts as in progress for this long after its last step. */
const GESTURE_SETTLE_MS = 200;

interface Anchor {
  element: HTMLElement | null;
  top: number;
  scrollTop: number;
  scrollHeight: number;
  first: ChatMessage | undefined;
  applied: boolean;
  requestedAt: number;
}

/** Render loaded history continuously; fetching older data is a scroll action. */
export function useContinuousHistory(input: {
  messages: ChatMessage[] | null;
  conversationKey?: string | null;
  loading: boolean;
  hasEarlier: boolean;
  loadingEarlier?: boolean;
  loadEarlier?: () => Promise<boolean>;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  // Render-facing mirror of pinnedRef; only flips on a real change.
  const [atEnd, setAtEnd] = useState(true);
  // Set while a scroll-to-end is animating so intermediate positions do not unpin.
  const seekingEndRef = useRef(false);
  const inputRef = useRef(input);
  inputRef.current = input;
  const anchorRef = useRef<Anchor | null>(null);
  const requestRef = useRef(0);
  const busyRef = useRef(false);
  const settleCleanupRef = useRef<(() => void) | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousScrollTopRef = useRef(0);
  const restoredScrollTopRef = useRef<number | null>(null);
  const resizeScrollTopRef = useRef<number | null>(null);
  const sendFollowSequenceRef = useRef(0);
  const pendingSendFollowRef = useRef<{
    token: number;
    userCount: number;
    lastUser: ChatMessage | undefined;
  } | null>(null);
  // One physical gesture may start one bounded history request. Scroll-anchor
  // compensation emits synthetic scroll events after a prepend; those events
  // must not immediately start another request and bypass the yield/Continue
  // boundary for a very large turn.
  const historyGestureArmedRef = useRef(false);
  // A held pointer (scrollbar drag, text selection) must not be fought by
  // streaming deltas snapping the transcript back to the tail.
  const pointerHeldRef = useRef(false);
  // While the reader is mid-scroll, tail updates must not snap the viewport
  // back: inside the threshold the reader is still pinned, so a streaming delta
  // would otherwise cancel each smooth wheel step and trap them at the end.
  const gestureUntilRef = useRef(0);
  const markGesture = useCallback(() => {
    gestureUntilRef.current = performance.now() + GESTURE_SETTLE_MS;
  }, []);

  /** The reader chose to leave the live tail; stop following it. */
  const unpin = useCallback(() => {
    pendingSendFollowRef.current = null;
    seekingEndRef.current = false;
    if (!pinnedRef.current) return;
    pinnedRef.current = false;
    setAtEnd(false);
  }, []);

  const stopSettling = useCallback(() => {
    settleCleanupRef.current?.();
    settleCleanupRef.current = null;
    restoredScrollTopRef.current = null;
    if (anchorRef.current?.applied) anchorRef.current = null;
  }, []);

  const captureAnchor = useCallback((): Anchor | null => {
    const body = bodyRef.current;
    if (!body) return null;
    const top = body.getBoundingClientRect().top;
    const element = [...body.querySelectorAll<HTMLElement>('.msg[data-history-key]')]
      .find((row) => row.getBoundingClientRect().bottom > top) ?? null;
    return {
      element, top: element?.getBoundingClientRect().top ?? top,
      scrollTop: body.scrollTop, scrollHeight: body.scrollHeight,
      first: inputRef.current.messages?.[0], applied: false,
      requestedAt: anchorRef.current?.requestedAt ?? performance.now(),
    };
  }, []);

  const loadAtTop = useCallback(async (attempt = 0) => {
    const body = bodyRef.current;
    const current = inputRef.current;
    // Start one bounded read while the user approaches the top, not only once
    // they have run out of content. No mount-time/eager whole-session download.
    if (!body || body.scrollTop > Math.min(1200, Math.max(320, body.clientHeight * 1.5)) || current.loading || current.loadingEarlier
      || !current.hasEarlier || !current.loadEarlier || busyRef.current || !historyGestureArmedRef.current) return;
    historyGestureArmedRef.current = false;
    stopSettling();
    if (retryRef.current) clearTimeout(retryRef.current);
    anchorRef.current = captureAnchor();
    pinnedRef.current = false;
    setAtEnd(false);
    busyRef.current = true;
    const request = ++requestRef.current;
    try {
      const loaded = await current.loadEarlier();
      if (request !== requestRef.current) return;
      if (!loaded) {
        anchorRef.current = null;
        // A shared worker poll may own the request slot. Retry only briefly,
        // then wait for another upward scroll instead of spinning on failure.
        if (attempt < 2) retryRef.current = setTimeout(() => void loadAtTop(attempt + 1), 500);
      }
    } catch {
      if (request === requestRef.current) anchorRef.current = null;
    } finally {
      if (request === requestRef.current) busyRef.current = false;
    }
  }, [captureAnchor, stopSettling]);

  useLayoutEffect(() => {
    requestRef.current += 1;
    busyRef.current = false;
    anchorRef.current = null;
    pendingSendFollowRef.current = null;
    // The scroll container is intentionally reused across conversations. Do not
    // let an unfinished gesture or held pointer from the previous owner veto the
    // new owner's initial tail snap.
    pointerHeldRef.current = false;
    gestureUntilRef.current = 0;
    pinnedRef.current = true;
    seekingEndRef.current = false;
    setAtEnd(true);
    historyGestureArmedRef.current = false;
    stopSettling();
    resizeScrollTopRef.current = null;
    const body = bodyRef.current;
    if (body) {
      // Reopening history restores content, not its old reading position. A
      // layout effect makes the committed transcript reach the tail before the
      // browser paints or a passive message effect can be skipped/vetoed.
      body.scrollTop = body.scrollHeight;
      previousScrollTopRef.current = body.scrollTop;
    } else {
      previousScrollTopRef.current = 0;
    }
    if (retryRef.current) clearTimeout(retryRef.current);
    return () => {
      requestRef.current += 1;
      stopSettling();
      if (retryRef.current) clearTimeout(retryRef.current);
    };
  }, [input.conversationKey, stopSettling]);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const body = bodyRef.current;
    if (!anchor || !body || anchor.applied || input.messages?.[0] === anchor.first) return;
    anchor.applied = true;
    const restore = () => {
      if (anchorRef.current !== anchor) return;
      body.scrollTop = anchor.element?.isConnected
        ? body.scrollTop + anchor.element.getBoundingClientRect().top - anchor.top
        : anchor.scrollTop + body.scrollHeight - anchor.scrollHeight;
      restoredScrollTopRef.current = body.scrollTop;
      previousScrollTopRef.current = body.scrollTop;
    };
    restore();
    if (process.env.NODE_ENV === 'development') {
      // User Timing is local DevTools evidence, not telemetry or a network-only
      // proxy for readiness. Two frames include the committed prepend's paint.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!body.isConnected) return;
        performance.measure('cortex:history-load-visible', { start: anchor.requestedAt, end: performance.now() });
      }));
    }
    let frame = requestAnimationFrame(() => {
      restore();
      frame = requestAnimationFrame(restore);
    });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(restore);
    }) : null;
    // Only rows above/at the anchor can move it. Tail resizes must not keep
    // forcing layout/scroll writes across the entire loaded transcript.
    for (const child of body.children) {
      observer?.observe(child);
      if (child === anchor.element || anchor.element && child.contains(anchor.element)) break;
    }
    const timer = setTimeout(stopSettling, 2000);
    settleCleanupRef.current = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      observer?.disconnect();
    };
  }, [input.messages, stopSettling]);

  const handleScroll = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    const previousTop = previousScrollTopRef.current;
    previousScrollTopRef.current = body.scrollTop;
    // The scroll event from a viewport-resize compensation can arrive after the
    // next resize already re-wrapped the text; it is not the reader leaving the
    // tail, so it must not unpin.
    if (resizeScrollTopRef.current !== null && Math.abs(body.scrollTop - resizeScrollTopRef.current) <= 1) return;
    resizeScrollTopRef.current = null;
    if (anchorRef.current?.applied) {
      // Ignore our own compensation, not every scroll for a fixed two seconds.
      if (restoredScrollTopRef.current !== null && Math.abs(body.scrollTop - restoredScrollTopRef.current) <= 1) return;
      stopSettling();
    }
    if (busyRef.current) anchorRef.current = captureAnchor();
    // Smooth-scroll and momentum steps keep the reader's gesture alive.
    if (performance.now() < gestureUntilRef.current) markGesture();
    const distance = body.scrollHeight - body.scrollTop - body.clientHeight;
    const movedUp = body.scrollTop < previousTop - 1;
    // Within the threshold a pinned reader stays pinned, including when content
    // shrinking under the tail clamps scrollTop upward. An unpinned reader
    // re-pins only by moving down into the band, so an upward step that lands
    // inside it after leaving does not re-attach them.
    const nearEnd = distance <= TAIL_FOLLOW_THRESHOLD_PX && (pinnedRef.current || !movedUp);
    if (nearEnd) seekingEndRef.current = false;
    pinnedRef.current = nearEnd || seekingEndRef.current;
    setAtEnd(pinnedRef.current);
    if (!seekingEndRef.current && body.scrollTop < previousTop && historyGestureArmedRef.current) void loadAtTop();
  }, [captureAnchor, loadAtTop, markGesture, stopSettling]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    // Stop image/prepend compensation when the reader intentionally moves.
    const cancelSeek = () => { seekingEndRef.current = false; };
    const gesture = () => {
      pendingSendFollowRef.current = null;
      cancelSeek();
      stopSettling();
      if (!busyRef.current) historyGestureArmedRef.current = true;
      // Whether this leaves the tail is decided by the threshold in
      // handleScroll; meanwhile tail updates hold off so they cannot cancel it.
      markGesture();
    };
    const wheel = (event: WheelEvent) => {
      gesture();
      if (event.deltaY < 0) void loadAtTop(); // Also works when history fits the viewport.
    };
    body.addEventListener('wheel', wheel, { passive: true });
    const pointerDown = () => {
      pointerHeldRef.current = true;
      gesture();
    };
    const pointerUp = () => { pointerHeldRef.current = false; };
    const keyDown = () => gesture();
    body.addEventListener('touchstart', gesture, { passive: true });
    body.addEventListener('touchmove', gesture, { passive: true });
    body.addEventListener('touchend', gesture, { passive: true });
    body.addEventListener('pointerdown', pointerDown);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', pointerUp);
    body.addEventListener('keydown', keyDown);
    return () => {
      body.removeEventListener('wheel', wheel);
      body.removeEventListener('touchstart', gesture);
      body.removeEventListener('touchmove', gesture);
      body.removeEventListener('touchend', gesture);
      body.removeEventListener('pointerdown', pointerDown);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', pointerUp);
      body.removeEventListener('keydown', keyDown);
    };
  }, [loadAtTop, markGesture, stopSettling]);

  // `#chat-body` disables native scroll anchoring, so a viewport resize (e.g.
  // dragging the side-panel divider) re-wraps text while scrollTop stays put and
  // the reading position drifts. Keep the tail pinned, or else keep the row the
  // reader was looking at in the same place.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || typeof ResizeObserver !== 'function') return;
    let reading: { element: HTMLElement; offset: number } | null = null;
    let captureTimer: ReturnType<typeof setTimeout> | null = null;
    const captureReading = () => {
      captureTimer = null;
      const anchor = pinnedRef.current ? null : captureAnchor();
      reading = anchor?.element ? { element: anchor.element, offset: anchor.top - body.getBoundingClientRect().top } : null;
    };
    const scheduleCapture = () => {
      if (captureTimer) clearTimeout(captureTimer);
      captureTimer = setTimeout(captureReading, 120);
    };
    let lastWidth = body.clientWidth;
    let lastHeight = body.clientHeight;
    const observer = new ResizeObserver(() => {
      if (body.clientWidth === lastWidth && body.clientHeight === lastHeight) return;
      const widthChanged = body.clientWidth !== lastWidth;
      const heightDelta = body.clientHeight - lastHeight;
      lastWidth = body.clientWidth;
      lastHeight = body.clientHeight;
      // A history prepend owns scroll compensation until it settles.
      if (anchorRef.current) return;
      if (pendingSendFollowRef.current && !pinnedRef.current && !widthChanged) {
        // Clearing a tall composer can grow the transcript before its optimistic
        // row mounts. Preserve the exact reading position during that gap; the
        // pending send's layout effect will snap once, after the new row exists.
        reading = null;
        scheduleCapture();
      } else if (pinnedRef.current) {
        body.scrollTop = body.scrollHeight;
      } else if (!widthChanged) {
        // Height-only change (composer drag, panel below resizing): nothing
        // re-wraps, so keep the bottom edge — where the latest message sits —
        // fixed, like the composer pushing the transcript up.
        body.scrollTop -= heightDelta;
        reading = null;
        scheduleCapture();
      } else if (reading?.element.isConnected) {
        body.scrollTop += reading.element.getBoundingClientRect().top - body.getBoundingClientRect().top - reading.offset;
      }
      previousScrollTopRef.current = body.scrollTop;
      resizeScrollTopRef.current = body.scrollTop;
    });
    observer.observe(body);
    body.addEventListener('scroll', scheduleCapture, { passive: true });
    return () => {
      observer.disconnect();
      body.removeEventListener('scroll', scheduleCapture);
      if (captureTimer) clearTimeout(captureTimer);
    };
  }, [captureAnchor]);

  const scrollActiveTail = useCallback(() => {
    const body = bodyRef.current;
    if (!body || !pinnedRef.current || anchorRef.current || pointerHeldRef.current
      || performance.now() < gestureUntilRef.current) return;
    body.scrollTop = body.scrollHeight;
    previousScrollTopRef.current = body.scrollTop;
  }, []);

  /** Re-pin to the live tail, abandoning any older-history read in flight. */
  const repin = useCallback(() => {
    // An in-flight read keeps re-capturing the scroll anchor, and an anchor
    // makes every tail scroll a no-op, so the stream would stop being followed.
    requestRef.current += 1;
    busyRef.current = false;
    if (retryRef.current) clearTimeout(retryRef.current);
    stopSettling();
    anchorRef.current = null;
    pointerHeldRef.current = false;
    gestureUntilRef.current = 0;
    pinnedRef.current = true;
    setAtEnd(true);
  }, [stopSettling]);

  /** Jump back to the live tail and resume following it. */
  const scrollToEnd = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    pendingSendFollowRef.current = null;
    repin();
    seekingEndRef.current = true;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    body.scrollTo({ top: body.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [repin]);

  /** Arm a one-shot tail snap for the user row that this send will append. */
  const followTail = useCallback(() => {
    const messages = inputRef.current.messages ?? [];
    const users = messages.filter((message) => message.role === 'user');
    const token = ++sendFollowSequenceRef.current;
    pendingSendFollowRef.current = {
      token,
      userCount: users.length,
      lastUser: users.at(-1),
    };
    return () => {
      if (pendingSendFollowRef.current?.token === token) pendingSendFollowRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const pending = pendingSendFollowRef.current;
    if (!pending) return;
    const messages = input.messages ?? [];
    const users = messages.filter((message) => message.role === 'user');
    const lastUser = users.at(-1);
    // A history prepend or transcript refresh is not the row submitted by this
    // send. Complete only after a distinct trailing user row has mounted.
    if (users.length <= pending.userCount || lastUser === pending.lastUser
      || messages.at(-1) !== lastUser) return;
    pendingSendFollowRef.current = null;
    const body = bodyRef.current;
    if (!body) return;
    repin();
    seekingEndRef.current = false;
    body.scrollTop = body.scrollHeight;
    previousScrollTopRef.current = body.scrollTop;
  }, [input.messages, repin]);

  return { bodyRef, handleScroll, scrollActiveTail, atEnd, scrollToEnd, followTail, releaseTail: unpin };
}
