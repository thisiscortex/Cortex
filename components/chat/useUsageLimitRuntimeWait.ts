'use client';

import { useCallback, useEffect, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { subscribeSessionRuntime } from '../session-workspace/sessionRuntimePoller';
import type { ActiveStreamControl } from '@/components/session-workspace/types';
import type { GoalLiveStatus } from './types';

interface UsageLimitRuntimeWait {
  type: 'usage_limit';
  status: 'waiting';
  provider: 'claude' | 'codex';
  resetsAt: number;
  attempt: number;
  message: string;
  sessionId: string;
  turnId: string;
}

interface UsageLimitRuntimeWatch {
  key: string;
  runtimeUrl: string;
  sessionUrl: string;
  turnId: string;
}

const USAGE_LIMIT_UNCONFIRMED_SNAPSHOT_MS = 15_000;

export function usageLimitRuntimeStateUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl, 'http://cortex.local');
    if (!/^\/api\/session\/[^/]+\/[^/]+$/.test(url.pathname)) return null;
    url.searchParams.set('runtime', '1');
    return `${url.pathname}?${url.searchParams.toString()}`;
  } catch {
    return null;
  }
}

export function usageLimitLiveStatus(message: { status?: unknown; resetsAt?: unknown }): GoalLiveStatus {
  const resetsAt = typeof message.resetsAt === 'number' ? message.resetsAt : undefined;
  const resetDate = resetsAt !== undefined ? new Date(resetsAt * 1000).toLocaleString() : null;
  return {
    status: 'usage_limited',
    resetsAt,
    reason: message.status === 'retrying'
      ? 'Usage is available again. Continuing this session now…'
      : resetDate
        ? `Cortex will keep this task open and continue automatically after the limit resets at ${resetDate}.`
        : 'Cortex will keep this task open and continue automatically when the limit resets.',
  };
}

/**
 * The badge a usage-limited turn keeps after the user stops it: the limit is
 * still in effect, but nothing will continue automatically any more.
 */
export function usageLimitStoppedStatus(current: GoalLiveStatus): GoalLiveStatus {
  const resetDate = typeof current.resetsAt === 'number'
    ? new Date(current.resetsAt * 1000).toLocaleString()
    : null;
  return {
    status: 'usage_limited',
    resetsAt: current.resetsAt,
    stopped: true,
    reason: resetDate
      ? `Stopped. Usage resets at ${resetDate}; send a message to continue after that.`
      : 'Stopped. Send a message to continue once usage resets.',
  };
}

function runtimeUsageLimitWait(value: unknown): UsageLimitRuntimeWait | null {
  const wait = value as Partial<UsageLimitRuntimeWait> | null;
  if (!wait || wait.type !== 'usage_limit' || wait.status !== 'waiting') return null;
  if ((wait.provider !== 'claude' && wait.provider !== 'codex')
    || typeof wait.resetsAt !== 'number'
    || typeof wait.sessionId !== 'string'
    || typeof wait.turnId !== 'string') return null;
  return wait as UsageLimitRuntimeWait;
}

export function useUsageLimitRuntimeWait({
  activeKeyRef,
  streamControlRef,
  setGoalLiveStatus,
  setResponding,
  setStreamingReply,
}: {
  activeKeyRef: MutableRefObject<string | null>;
  streamControlRef: MutableRefObject<ActiveStreamControl | null>;
  setGoalLiveStatus: Dispatch<SetStateAction<GoalLiveStatus | null>>;
  setResponding: Dispatch<SetStateAction<boolean>>;
  setStreamingReply: Dispatch<SetStateAction<boolean>>;
}) {
  const [watch, setWatch] = useState<UsageLimitRuntimeWatch | null>(null);

  const clearUsageLimitRuntimeWait = useCallback(() => {
    if (streamControlRef.current?.sendToken.startsWith('usage-limit:')) {
      streamControlRef.current = null;
    }
    setWatch(null);
  }, [streamControlRef]);

  const restoreUsageLimitWait = useCallback((key: string, sessionUrl: string, value: unknown) => {
    const wait = runtimeUsageLimitWait(value);
    if (!wait || activeKeyRef.current !== key) return false;
    const runtimeUrl = usageLimitRuntimeStateUrl(sessionUrl);
    if (!runtimeUrl) return false;
    const nextStatus = usageLimitLiveStatus(wait);
    setGoalLiveStatus(current => current
      && Object.keys(current).length === Object.keys(nextStatus).length
      && Object.entries(nextStatus).every(([key, value]) => Object.hasOwn(current, key)
        && current[key as keyof GoalLiveStatus] === value) ? current : nextStatus);
    // A parked wait is done from the user's point of view: the composer sends
    // (the server supersedes the wait) and only the badge's checkbox keeps
    // Stop, through the retained control below.
    setResponding(false);
    setStreamingReply(false);
    streamControlRef.current = {
      interruptUrl: sessionUrl.replace(/([?#].*)?$/, '/interrupt$1'),
      steerUrl: sessionUrl.replace(/([?#].*)?$/, '/steer$1'),
      turnId: wait.turnId,
      provider: wait.provider,
      startKey: key,
      sendToken: `usage-limit:${wait.turnId}`,
    };
    setWatch((current) => (
      current?.key === key
      && current.runtimeUrl === runtimeUrl
      && current.sessionUrl === sessionUrl
      && current.turnId === wait.turnId
        ? current
        : { key, runtimeUrl, sessionUrl, turnId: wait.turnId }
    ));
    return true;
  }, [activeKeyRef, setGoalLiveStatus, setResponding, setStreamingReply, streamControlRef]);

  useEffect(() => {
    if (!watch) return;
    const currentWatch = watch;
    let cancelled = false;
    // The shared poller hands a new subscriber its cached or in-flight read,
    // which can predate the park (another observer read it while the turn
    // was still running). Until this watch has seen its own wait, such a
    // snapshot says nothing about the wait, so it must not end it. A parked
    // turn cannot retry within this window: its reset is minutes away.
    let confirmed = false;
    const startedAt = Date.now();
    const unsubscribe = subscribeSessionRuntime(currentWatch.runtimeUrl, 5_000, () => runtimeState => {
      if (cancelled || activeKeyRef.current !== currentWatch.key) return;
      const wait = runtimeState.usageLimit as { turnId?: unknown } | null | undefined;
      if (wait?.turnId === currentWatch.turnId) confirmed = true;
      else if (!confirmed && Date.now() - startedAt < USAGE_LIMIT_UNCONFIRMED_SNAPSHOT_MS) return;
      if (restoreUsageLimitWait(currentWatch.key, currentWatch.sessionUrl, runtimeState.usageLimit)) return;
      setGoalLiveStatus(null);
      if (runtimeState.activeTurn === true) { setResponding(true); setStreamingReply(false); return; }
      setResponding(false); setStreamingReply(false);
      setWatch(candidate => candidate === currentWatch ? null : candidate);
      if (streamControlRef.current?.sendToken === `usage-limit:${currentWatch.turnId}`) streamControlRef.current = null;
    }, { notifyOnValidation: true });
    return () => { cancelled = true; unsubscribe(); };
  }, [activeKeyRef, restoreUsageLimitWait, setGoalLiveStatus, setResponding, setStreamingReply, streamControlRef, watch]);

  return { clearUsageLimitRuntimeWait, restoreUsageLimitWait };
}
