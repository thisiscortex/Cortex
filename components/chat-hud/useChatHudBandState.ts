'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * `idle` — band collapsed and non-interactive; the composer stays visible.
 * `recent` — band shown at glanceable opacity for `RECENT_HOLD_MS` after activity.
 * `engaged` — band fully readable and interactive; pinned open.
 */
export type ChatHudBandState = 'idle' | 'recent' | 'engaged';

/** Hermes holds the band open for 1100ms after activity (06-hermes-hud-architecture.md §11). */
const RECENT_HOLD_MS = 1100;

export interface UseChatHudBandStateInput {
  /**
   * A signature of the *message content*, not the store write. Hermes watches
   * content signatures specifically so unrelated republishes, timestamp
   * updates, or hydration writes cannot keep the band permanently open.
   */
  signature: string;
  /** Approval, clarification, or any other "agent is waiting on the user" condition. */
  awaitingInput: boolean;
  /** A sent turn is still waiting for or streaming its reply. */
  waitingForReply: boolean;
  /**
   * The user explicitly pinned the band open from the chrome row. Every other
   * path into `engaged` is incidental — composer focus, an approval, an
   * in-flight turn — and all three are unavailable during a live voice call,
   * which swaps the textarea out for the voice stage and leaves long stretches
   * with no turn running. Without an explicit pin the transcript collapses and
   * there is no way to bring it back.
   */
  pinned: boolean;
}

/**
 * The HUD's three visual states
 * (plans/cortex-chat-hud/06-hermes-hud-architecture.md §11).
 *
 * A sent turn pins the band so the newest user message and ChatView's existing
 * thinking/streaming indicator cannot disappear while the user is waiting for
 * the reply. Once the turn settles, ordinary recent/idle timing resumes.
 *
 * Composer focus is read from the DOM (`focusin`/`focusout` against
 * `#chat-input`) rather than threaded through `ChatView` as a prop, so the
 * real composer needs no HUD-specific callback wiring.
 */
export function useChatHudBandState({ signature, awaitingInput, waitingForReply, pinned }: UseChatHudBandStateInput): ChatHudBandState {
  const [composerFocused, setComposerFocused] = useState(false);
  const [recent, setRecent] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    const readFocus = () => {
      const active = document.activeElement;
      setComposerFocused(!!active && !!active.closest('#chat-input'));
    };
    readFocus();
    document.addEventListener('focusin', readFocus);
    document.addEventListener('focusout', readFocus);
    return () => {
      document.removeEventListener('focusin', readFocus);
      document.removeEventListener('focusout', readFocus);
    };
  }, []);

  useEffect(() => {
    // First observed signature is the initial render, not activity — arming
    // the hold here would flash the band open on every HUD open.
    if (seenSignatureRef.current === null) {
      seenSignatureRef.current = signature;
      return;
    }
    if (seenSignatureRef.current === signature) return;
    seenSignatureRef.current = signature;
    setRecent(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setRecent(false), RECENT_HOLD_MS);
  }, [signature]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  if (pinned || composerFocused || awaitingInput || waitingForReply) return 'engaged';
  return recent ? 'recent' : 'idle';
}
