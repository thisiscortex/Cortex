'use client';

import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { subscribeSessionRuntime } from '../sessionRuntimePoller';
import { usageLimitRuntimeStateUrl } from '@/components/chat/useUsageLimitRuntimeWait';
import type { ActiveStreamControl, Provider, SteeringUiState } from '../types';
import { sameReattachedTurnView, type ReattachedTurnView } from '../workerTranscriptPolicy';

const REATTACH_POLL_MS = 2_000;
const REATTACH_TOKEN_PREFIX = 'reattach:';

export function isReattachedTurnControl(control: ActiveStreamControl | null): boolean {
  return !!control?.sendToken.startsWith(REATTACH_TOKEN_PREFIX);
}

interface RuntimeTurnState {
  readonly activeTurn: boolean;
  readonly activeTurnId: string | null;
}

function runtimeTurnState(value: unknown): RuntimeTurnState {
  const state = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    activeTurn: state.activeTurn === true,
    activeTurnId: typeof state.activeTurnId === 'string' && state.activeTurnId ? state.activeTurnId : null,
  };
}

/**
 * Re-arms Stop/steer for a Cortex-owned turn that is still running on the
 * server after this renderer lost its stream — switching conversations
 * mid-turn deliberately abandons the stream (a disconnect is not a Stop), so
 * reopening the conversation would otherwise show a turn nobody can stop.
 *
 * The server's turn-control registry is the only source of the turn id; this
 * hook never invents one from transcript text. It stands down whenever another
 * owner (a new send, a usage-limit wait) holds `streamControlRef`, and calls
 * `onTurnFinished` once the observed turn ends so the transcript reconciles.
 */
export function useRunningTurnReattach({
  activeKey,
  sessionUrl,
  provider,
  navigationEpoch,
  enabled,
  activeKeyRef,
  streamControlRef,
  setResponding,
  setStreamingReply,
  setSteeringState,
  setReattachedTurnView,
  onTurnFinished,
}: {
  activeKey: string | null;
  sessionUrl: string | null;
  provider: Provider | undefined;
  navigationEpoch: number;
  enabled: boolean;
  activeKeyRef: MutableRefObject<string | null>;
  streamControlRef: MutableRefObject<ActiveStreamControl | null>;
  setResponding: Dispatch<SetStateAction<boolean>>;
  setStreamingReply: Dispatch<SetStateAction<boolean>>;
  setSteeringState: Dispatch<SetStateAction<SteeringUiState>>;
  setReattachedTurnView: Dispatch<SetStateAction<ReattachedTurnView | null>>;
  onTurnFinished: (key: string) => void;
}): void {
  const onTurnFinishedRef = useRef(onTurnFinished);
  onTurnFinishedRef.current = onTurnFinished;

  useEffect(() => {
    if (!enabled || !activeKey || !sessionUrl || !provider) return;
    const runtimeUrl = usageLimitRuntimeStateUrl(sessionUrl);
    if (!runtimeUrl) return;
    const key = activeKey;
    const tokenFor = (turnId: string) => `${REATTACH_TOKEN_PREFIX}${turnId}`;
    let cancelled = false;
    // The turn this view re-attached to. It stays set after the user presses
    // Stop (which releases the control) so the transcript still reconciles
    // once the provider has actually wound the turn down.
    let watchedTurnId: string | null = null;
    const ownsControl = (turnId: string) => streamControlRef.current?.sendToken === tokenFor(turnId);
    const clearPublishedView = (turnId: string) => {
      setReattachedTurnView((current) => (
        current?.key === key
        && current.turnId === turnId
        && current.provider === provider
        && current.navigationEpoch === navigationEpoch
          ? null
          : current
      ));
    };
    const publishView = (turnId: string) => {
      const next: ReattachedTurnView = { key, turnId, provider, navigationEpoch };
      setReattachedTurnView((current) => sameReattachedTurnView(current, next) ? current : next);
    };

    const apply = (state: RuntimeTurnState) => {
      if (watchedTurnId) {
        const watched = watchedTurnId;
        // `activeTurnId` is null while a stop is winding down; keep waiting.
        const stillRunning = state.activeTurn && (state.activeTurnId === watched || state.activeTurnId === null);
        if (stillRunning) {
          if (streamControlRef.current && !ownsControl(watched)) {
            watchedTurnId = null;
            clearPublishedView(watched);
            return;
          }
          // A same-key reopen resets `responding`; re-assert it while this
          // view still owns the control.
          if (ownsControl(watched) && state.activeTurnId === watched) setResponding(true);
          return;
        }
        const owned = ownsControl(watched);
        if (owned) streamControlRef.current = null;
        watchedTurnId = null;
        clearPublishedView(watched);
        if (owned || !streamControlRef.current) {
          setResponding(false);
          setStreamingReply(false);
          setSteeringState('idle');
        }
        onTurnFinishedRef.current(key);
      }
      const turnId = state.activeTurnId;
      if (!turnId || streamControlRef.current) return;
      watchedTurnId = turnId;
      streamControlRef.current = {
        interruptUrl: sessionUrl.replace(/([?#].*)?$/, '/interrupt$1'),
        steerUrl: sessionUrl.replace(/([?#].*)?$/, '/steer$1'),
        turnId,
        provider,
        startKey: key,
        sendToken: tokenFor(turnId),
      };
      publishView(turnId);
      setResponding(true);
      setStreamingReply(false);
    };

    const unsubscribe = subscribeSessionRuntime(runtimeUrl, REATTACH_POLL_MS, () => data => {
      if (cancelled || activeKeyRef.current !== key) return;
      if (!watchedTurnId && streamControlRef.current) return;
      apply(runtimeTurnState(data));
    }, { notifyOnValidation: true });
    return () => {
      cancelled = true;
      unsubscribe();
      const watched = watchedTurnId;
      if (watched && ownsControl(watched)) streamControlRef.current = null;
      if (watched) clearPublishedView(watched);
    };
  }, [activeKey, activeKeyRef, enabled, navigationEpoch, provider, sessionUrl, setReattachedTurnView, setResponding, setSteeringState, setStreamingReply, streamControlRef]);
}
