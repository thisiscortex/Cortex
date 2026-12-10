import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useProviderModelDiscovery } from '@/components/session-workspace/hooks/useProviderModelDiscovery';
import type { EngineKind } from '@/lib/engines/types';

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const check = (value: unknown, message: string) => { if (!value) throw new Error(message); };

/** Cross a real frame inside the empty-key gap during provider restoration. */
export async function verifyProviderModelDiscovery(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const calls: EngineKind[] = [];
  const refresh = async (provider: EngineKind) => { calls.push(provider); };
  const base = { provider: 'codex' as EngineKind, catalogReady: true, activeKey: null as string | null, cliConversation: true, historyReady: false, historyError: false };
  function Probe(props: typeof base) { useProviderModelDiscovery({ ...props, refresh }); return null; }
  const render = (overrides: Partial<typeof base>) => flushSync(() => root.render(<Probe {...base} {...overrides} />));
  try {
    render({}); // Provider reset's transient empty chat.
    await frame();
    render({ activeKey: 'codex:local:project:session' });
    await frame(); await frame();
    check(calls.length === 0, 'model discovery overtook remembered-history restoration');
    render({ activeKey: 'codex:local:project:session', historyReady: true });
    await frame(); await frame();
    check(calls.join() === 'codex', 'ready history did not release model discovery');
    render({ activeKey: 'codex:local:project:another' });
    render({ activeKey: 'codex:local:project:another', historyReady: true });
    await frame(); await frame();
    check(calls.join() === 'codex', 'same-provider session navigation rediscovered models unnecessarily');
    render({ provider: 'claude', activeKey: 'codex:local:project:another', historyReady: true });
    await frame(); await frame();
    check(calls.join() === 'codex', 'old provider readiness released the new provider too early');
    render({ provider: 'claude', activeKey: 'draft:claude:1' });
    await frame(); await frame();
    check(calls.join() === 'codex,claude', 'a fresh draft waited for nonexistent history');
    render({ provider: 'local' });
    await frame(); await frame();
    check(calls.join() === 'codex,claude,local', 'empty provider setup lost model discovery');
    render({ provider: 'kimi', activeKey: 'kimi:local:project:failed', historyError: true });
    await frame(); await frame();
    check(calls.at(-1) === 'kimi', 'a history error stranded model recovery');
    render({ provider: 'grok' });
    await frame();
    render({ provider: 'codex', activeKey: 'codex:local:project:session', historyReady: true });
    await frame(); await frame();
    check(!calls.includes('grok') && calls.at(-1) === 'codex', 'rapid provider navigation did not cancel deferred discovery');
  } finally {
    root.unmount();
    host.remove();
  }
}
