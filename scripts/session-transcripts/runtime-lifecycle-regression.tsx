import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useSessionApprovalSync } from '../../components/secondary-chat/useSessionApprovalSync';
import { useRunningTurnReattach } from '../../components/session-workspace/hooks/useRunningTurnReattach';
import { useUsageLimitRuntimeWait } from '../../components/chat/useUsageLimitRuntimeWait';
import { readSessionRuntime } from '../../components/session-workspace/sessionRuntimePoller';
import type { ActiveStreamControl, SteeringUiState } from '../../components/session-workspace/types';
import type { GoalLiveStatus } from '../../components/chat/types';
import type { PendingApprovalShape } from '../../lib/session-stream-events';
import type { ReattachedTurnView } from '../../components/session-workspace/workerTranscriptPolicy';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

/** Exercise the real state owners, rather than stand-in runtime subscribers. */
export async function verifyRuntimeLifecycle(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), original = window.fetch;
  const activeKeyRef = { current: 'runtime-lifecycle' };
  const streamControlRef: { current: ActiveStreamControl | null } = { current: null };
  const url = '/api/session/runtime-test/lifecycle?provider=codex';
  const token = () => streamControlRef.current?.sendToken;
  const goalStatus = () => (goal as GoalLiveStatus | null)?.status;
  let runtime: Record<string, unknown> = { activeTurn: false, activeTurnId: null, pendingApproval: null, usageLimit: null };
  let requests = 0, inFlight = 0, maxInFlight = 0, cancelledReads = 0, finished = 0;
  let setStatus!: React.Dispatch<React.SetStateAction<GoalLiveStatus | null>>;
  let setBusy!: React.Dispatch<React.SetStateAction<boolean>>;
  let responding = false, goal: GoalLiveStatus | null = null;
  const reattachedRef: { current: ReattachedTurnView | null } = { current: null };
  let facade!: ReturnType<typeof useUsageLimitRuntimeWait>;
  let setApproval!: React.Dispatch<React.SetStateAction<PendingApprovalShape | null>>;
  window.fetch = async (_input, init) => {
    requests++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    let counted = true;
    const body = JSON.stringify(runtime), etag = `"${encodeURIComponent(body)}"`;
    const conditional = new Headers(init?.headers).get('if-none-match') === etag;
    try {
      await new Promise<void>((resolve, reject) => {
        const done = () => { init?.signal?.removeEventListener('abort', abort); resolve(); };
        const timer = setTimeout(done, 80);
        const abort = () => { clearTimeout(timer); cancelledReads++; counted = false; inFlight--; reject(new DOMException('cancelled', 'AbortError')); };
        init?.signal?.addEventListener('abort', abort, { once: true });
      });
      return conditional ? new Response(null, { status: 304, headers: { ETag: etag } })
        : new Response(body, { headers: { 'Content-Type': 'application/json', ETag: etag } });
    } finally { if (counted) inFlight--; }
  };
  function RuntimeFixture({ fast }: { fast: boolean }) {
    const [approval, updateApproval] = useState<PendingApprovalShape | null>(null);
    const [busy, setResponding] = useState(false);
    const [, setStreamingReply] = useState(false);
    const [, setSteeringState] = useState<SteeringUiState>('idle');
    const [status, setGoalLiveStatus] = useState<GoalLiveStatus | null>(null);
    const [reattachedTurn, setReattachedTurnView] = useState<ReattachedTurnView | null>(null);
    useSessionApprovalSync(fast ? url : null, 'codex', approval, updateApproval);
    useRunningTurnReattach({ activeKey: 'runtime-lifecycle', sessionUrl: url, provider: 'codex', enabled: fast,
      navigationEpoch: 1,
      activeKeyRef, streamControlRef, setResponding, setStreamingReply, setSteeringState,
      setReattachedTurnView,
      onTurnFinished: () => { finished++; } });
    facade = useUsageLimitRuntimeWait({ activeKeyRef, streamControlRef, setGoalLiveStatus, setResponding, setStreamingReply });
    setStatus = setGoalLiveStatus; setBusy = setResponding; responding = busy; goal = status;
    reattachedRef.current = reattachedTurn; setApproval = updateApproval;
    return <span>{approval?.id ?? 'none'}:{String(busy)}:{status?.status ?? 'idle'}</span>;
  }
  const focus = async () => { window.dispatchEvent(new Event('focus')); await wait(150); };
  const waiting = (turnId: string) => ({ type: 'usage_limit', status: 'waiting', provider: 'codex',
    resetsAt: Math.floor(Date.now() / 1000) + 60, attempt: 1, message: 'fixture', sessionId: 'lifecycle', turnId });
  try {
    root.render(<RuntimeFixture fast />); await wait(150);
    check(requests === 1, 'actual approval and reattach hooks duplicated the initial GET');
    runtime = { ...runtime, activeTurn: true, activeTurnId: 'owned' }; await focus();
    check(token() === 'reattach:owned' && responding, 'running turn did not reattach');
    check(reattachedRef.current?.key === 'runtime-lifecycle' && reattachedRef.current.turnId === 'owned'
      && reattachedRef.current.provider === 'codex' && reattachedRef.current.navigationEpoch === 1,
    'running turn did not publish exact reattach ownership');
    const firstReattached = reattachedRef.current;
    setBusy(false); await wait(20); await focus();
    check(responding, 'same-session reopen must repair responding on a validated 304');
    check(reattachedRef.current === firstReattached, 'validated 304 duplicated reattach ownership');
    runtime = { ...runtime, pendingApproval: { type: 'approval', id: 'server-card', kind: 'command', title: 'Fixture', command: 'fixture' } };
    await focus(); check(host.textContent?.includes('server-card'), 'approval card was not restored');
    setApproval(null); await wait(20); await focus();
    check(host.textContent?.includes('server-card'), 'same-session reopen must repair approval on a validated 304');
    const usage = waiting('usage');
    runtime = { ...runtime, activeTurn: false, activeTurnId: null, pendingApproval: null, usageLimit: usage };
    check(facade.restoreUsageLimitWait(activeKeyRef.current, url, usage), 'usage wait did not restore');
    await wait(20); await focus();
    check(token() === 'usage-limit:usage' && goalStatus() === 'usage_limited' && !responding, 'parked wait must retain Stop ownership while allowing a new send');
    check(reattachedRef.current === null, 'replacement usage owner retained stale reattach observation');
    check(finished === 1, 'reattached turn must reconcile exactly once');
    setStatus(null); setBusy(false); await wait(20); await focus();
    check(goalStatus() === 'usage_limited' && !responding && token() === 'usage-limit:usage', 'same-session reopen must repair the parked badge and Stop owner on a validated 304');
    runtime = { ...runtime, activeTurn: true, activeTurnId: 'usage', usageLimit: null }; await focus();
    check(goal === null && responding, 'retry must remove wait badge while keeping the turn running');
    runtime = { ...runtime, activeTurn: false, activeTurnId: null }; await focus();
    check(!responding && streamControlRef.current === null && reattachedRef.current === null, 'completion did not release usage ownership');

    // A live stream/new send wins over an older shared HTTP response.
    runtime = { ...runtime, activeTurn: true, activeTurnId: 'stale', pendingApproval:
      { type: 'approval', id: 'old-http', kind: 'command', title: 'Old', command: 'fixture' } };
    window.dispatchEvent(new Event('focus'));
    setApproval({ url, id: 'new-stream', kind: 'command', title: 'Stream', command: 'fixture' });
    const sending: ActiveStreamControl = { provider: 'codex', startKey: activeKeyRef.current, turnId: 'sending',
      sendToken: 'send:new', interruptUrl: url, steerUrl: url };
    streamControlRef.current = sending;
    await wait(150);
    check(host.textContent?.includes('new-stream') && streamControlRef.current === sending && reattachedRef.current === null,
      'late read overwrote live approval, send ownership, or reattach observation');
    activeKeyRef.current = 'navigated'; streamControlRef.current = null;
    runtime = { ...runtime, activeTurnId: 'nav-stale' }; await focus();
    check(streamControlRef.current === null, 'navigation admitted a stale reattach');
    activeKeyRef.current = 'runtime-lifecycle'; streamControlRef.current = null;
    runtime = { activeTurn: false, activeTurnId: null, pendingApproval: null, usageLimit: null }; await focus();

    // Without a faster observer, the actual usage hook retains its 5 s policy.
    root.render(<RuntimeFixture fast={false} />); await wait(50);
    const before = requests, slowWait = waiting('slow-usage');
    runtime = { ...runtime, activeTurn: false, activeTurnId: null, usageLimit: slowWait };
    facade.restoreUsageLimitWait(activeKeyRef.current, url, slowWait);
    await wait(1200);
    check(requests === before + 1 && !responding && token() === 'usage-limit:slow-usage'
      && goalStatus() === 'usage_limited', 'parked usage-only hook must retain its owner without a faster poll');
    runtime = { ...runtime, activeTurn: false, activeTurnId: null, usageLimit: null };
    const completionStarted = performance.now();
    while (streamControlRef.current && performance.now() - completionStarted < 5200) await wait(20);
    check(!responding && goal === null && streamControlRef.current === null && requests === before + 2,
      'usage-only completion or five-second ownership changed');
    root.unmount(); await wait(100);

    // One cancelled opening must not cancel another owner; a fully cancelled
    // resource must not delete its newly opened replacement in finally().
    const firstController = new AbortController();
    const first = readSessionRuntime('/api/session/runtime-test/cancel?provider=codex', firstController.signal)
      .then(() => 'unexpected', error => error.name);
    const second = readSessionRuntime('/api/session/runtime-test/cancel?provider=codex');
    firstController.abort();
    check(await first === 'AbortError' && (await second).activeTurn === false, 'reader cancellation leaked across owners');
    const lastController = new AbortController();
    const cancelled = readSessionRuntime('/api/session/runtime-test/reopen?provider=codex', lastController.signal)
      .then(() => 'unexpected', error => error.name);
    lastController.abort();
    const reopened = readSessionRuntime('/api/session/runtime-test/reopen?provider=codex');
    check(await cancelled === 'AbortError' && (await reopened).activeTurn === false && cancelledReads > 0,
      'cancelled resource corrupted a new opening');
    check(maxInFlight === 1, 'runtime request ownership escaped its resource boundary');
    assertions.push('actual reattach and usage hooks: shared reads, retry/completion, five-second cadence, stream/navigation races and cancellation');
  } finally { root.unmount(); host.remove(); window.fetch = original; }
}
