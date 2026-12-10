import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useSessionApprovalSync } from '../../components/secondary-chat/useSessionApprovalSync';
import { readSessionRuntime, subscribeSessionRuntime } from '../../components/session-workspace/sessionRuntimePoller';
import type { PendingApprovalShape } from '../../lib/session-stream-events';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

export async function verifySharedRuntimeDeadline(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const original = window.fetch;
  let pending: null | { type: 'approval'; id: string; kind: 'command'; title: string; command: string } = null;
  let inFlight = 0, maxInFlight = 0, requests = 0, validators = 0;
  const slowUrl = '/api/session/runtime-test/slow?provider=codex';
  const url = '/api/session/runtime-test/deadline?provider=codex';
  const cleanup: (() => void)[] = [];
  window.fetch = async (_input, init) => {
    requests++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    const value = { activeTurn: !!pending, activeTurnId: pending ? 'turn' : null, pendingApproval: pending, usageLimit: null };
    const body = JSON.stringify(value); const etag = `"${body.length}-${pending?.id ?? 'none'}"`;
    const conditional = new Headers(init?.headers).get('if-none-match') === etag;
    await wait(80); inFlight--;
    if (conditional) { validators++; return new Response(null, { status: 304, headers: { ETag: etag } }); }
    return Response.json(value, { headers: { ETag: etag } });
  };
  function MainApproval() {
    const [approval, setApproval] = useState<PendingApprovalShape | null>(null);
    useSessionApprovalSync(url, 'codex', approval, setApproval);
    return <span data-runtime-approval>{approval?.id ?? 'none'}</span>;
  }
  try {
    root.render(<MainApproval />);
    cleanup.push(subscribeSessionRuntime(url, 2000, () => () => undefined));
    cleanup.push(subscribeSessionRuntime(url, 5000, () => () => undefined));
    const opening = readSessionRuntime(url);
    await opening; await wait(80);
    check(requests === 1 && maxInFlight === 1, 'three observers/opening issued duplicate runtime GETs');
    // Append immediately after a completed read: prove the worst polling phase.
    const started = performance.now();
    pending = { type: 'approval', id: 'deadline', kind: 'command', title: 'Deadline proof', command: 'fixture' };
    while (!host.textContent?.includes('deadline') && performance.now() - started < 1500) await wait(10);
    const latencyMs = performance.now() - started;
    check(host.textContent?.includes('deadline') && latencyMs <= 1500, `approval deadline exceeded: ${latencyMs}`);
    await wait(1100);
    check(validators > 0 && maxInFlight === 1, 'unchanged poll must use 304 and one in-flight read');
    assertions.push(`shared runtime approval deadline ${latencyMs.toFixed(1)} ms; one GET owner, 304 and opening coalescing`);
    cleanup.splice(0).forEach(stop => stop()); root.unmount();
    // A usage-only consumer retains its five-second cadence.
    pending = null; const before = requests;
    cleanup.push(subscribeSessionRuntime(slowUrl, 5000, () => () => undefined));
    await wait(1200);
    check(requests === before + 1, 'usage-only reader lost the five-second cadence');
    assertions.push('usage-only runtime consumer keeps five-second cadence and cleanup');
  } finally { cleanup.forEach(stop => stop()); root.unmount(); host.remove(); window.fetch = original; }
}
