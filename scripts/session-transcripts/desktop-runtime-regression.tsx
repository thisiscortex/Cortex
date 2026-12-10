import React from 'react';
import { createRoot } from 'react-dom/client';
import { useClaudeDesktopRuntime } from '../../components/external-session/useClaudeDesktopRuntime';
import type { DesktopSessionUiBridge } from '../../lib/external-session/desktop-ui-bridge';
import type { DesktopRuntime } from '../../lib/external-session/types';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function until(predicate: () => boolean, message: string) {
  const started = performance.now();
  while (!predicate() && performance.now() - started < 1500) await wait(10);
  check(predicate(), message);
}

export async function verifyDesktopRuntimeReconciliation(assertions: string[]) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const bridgeWindow = window as unknown as { claudeSessions?: { claudeDesktopControl?: DesktopSessionUiBridge } };
  const originalBridge = bridgeWindow.claudeSessions;
  const observed: { current: ReturnType<typeof useClaudeDesktopRuntime> | null } = { current: null };
  const pending: DesktopRuntime = { owner: 'claude-desktop', connected: true, status: 'available', phase: 'waiting_approval',
    canStop: true, controlId: 'receipt', revision: 'pending', permission: {
      title: 'Permission request: act on', body: 'Allow Claude to act on https://example.com?',
      decisions: ['allow_always'], requestId: 'receipt' } };
  const idle: DesktopRuntime = { ...pending, phase: 'idle', permission: null, canStop: false, controlId: null, revision: 'idle' };
  const unconfirmed = { ...pending, controlId: null, revision: 'unconfirmed', permission: { ...pending.permission!, decisions: [] } };
  let state = pending, holdNextRead = false, actions = 0, validations = 0;
  const gates: { read?: () => void; action?: () => void } = {};
  window.fetch = async (_input, init) => {
    if (holdNextRead) {
      holdNextRead = false;
      return new Promise<Response>(resolve => { gates.read = () => {
        state = idle;
        resolve(Response.json({ available: true, runtime: idle }, { headers: { ETag: '"idle"' } }));
      }; });
    }
    const etag = `"${state.revision}"`;
    if (new Headers(init?.headers).get('if-none-match') === etag) {
      validations++;
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return Response.json({ available: true, runtime: state }, { headers: { ETag: etag } });
  };
  bridgeWindow.claudeSessions = { claudeDesktopControl: { act: async input => {
    check(input.action === 'allow_always', 'renderer changed the selected permission choice');
    actions++;
    return new Promise(resolve => { gates.action = () => resolve({ ok: true,
      result: { available: true, confirmed: false, runtime: unconfirmed } }); });
  } } };
  function Fixture() {
    observed.current = useClaudeDesktopRuntime({ slug: 'desktop-race-fixture', sessionId: 'desktop-race-id' });
    return <span>{observed.current.view?.runtime?.phase}:{observed.current.error}</span>;
  }
  try {
    root.render(<Fixture />);
    await until(() => observed.current?.view?.runtime?.phase === 'waiting_approval', 'Desktop hook did not receive the initial permission');
    holdNextRead = true;
    window.dispatchEvent(new Event('focus'));
    await until(() => !!gates.read, 'the pre-action read was not captured');
    const action = observed.current!.act('allow_always', 'receipt');
    await until(() => !!gates.action, 'the renderer action was not forwarded');
    // This GET captured the old action sequence. Its idle body is correctly
    // fenced out of the hook but cached by the shared poller.
    gates.read!(); await wait(20);
    gates.action!(); await action; await wait(20);
    check(observed.current?.error, 'the unconfirmed action fixture did not display its pending outcome');
    // The next read is 304: the hook must still reconcile the cached idle body.
    window.dispatchEvent(new Event('focus'));
    await until(() => observed.current?.view?.runtime?.phase === 'idle' && !observed.current.error,
      'validated Desktop idle state was lost after an action-raced GET; unconfirmed error stayed stale');
    check(validations > 0 && actions === 1, 'reconciliation must validate the cached read without resending approval');
    assertions.push('Desktop approval action race reconciles 304 idle readback and clears stale unconfirmed errors without replay');
  } finally {
    gates.read?.(); gates.action?.(); root.unmount(); host.remove();
    window.fetch = originalFetch;
    if (originalBridge === undefined) delete bridgeWindow.claudeSessions; else bridgeWindow.claudeSessions = originalBridge;
  }
}
