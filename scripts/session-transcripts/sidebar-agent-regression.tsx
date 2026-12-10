import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EngineKind } from '@/lib/engines/types';
import { useSidebarAgent } from '@/components/session-workspace/hooks/useSidebarAgent';
import { useMcpSessionDraft } from '@/components/session-workspace/hooks/useMcpSessionDraft';

const wait = () => new Promise(resolve => setTimeout(resolve, 100));
const check = (value: unknown, message: string) => { if (!value) throw new Error(message); };
function AgentFixture({ open }: { open: (...args: unknown[]) => void }) {
  useSidebarAgent();
  const [provider, setProvider] = useState<EngineKind>('codex');
  const providerRef = useRef(provider); providerRef.current = provider;
  const skip = useRef<EngineKind | null>(null);
  const [, setTab] = useState<'local'>('local');
  useMcpSessionDraft(provider, providerRef, setProvider, setTab, skip, open);
  return <div>{provider}</div>;
}

export async function verifySidebarAgent() {
  const previous = window.claudeSessions, saved = localStorage.getItem('cortex.sidebar-folders');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let request: ((value: { id: string; command: Record<string, unknown>; expiresAt: number }) => void) | undefined;
  let onDraft: (() => void) | undefined;
  let draft: { provider: EngineKind; draft: true; cwd?: string; sidebarFolderId?: string } | null = null;
  const responses: Array<Record<string, unknown>> = [], opens: unknown[][] = [];
  Object.defineProperty(window, 'claudeSessions', { configurable: true, writable: true, value: {
    sidebarAgent: {
      onRequest(callback: typeof request) { request = callback; return () => { request = undefined; }; },
      respond(_id: string, result: Record<string, unknown>) { responses.push(result); },
    },
    sessionOpen: {
      async takeDraft() { const target = draft; draft = null; return target; },
      onDraft(callback: () => void) { onDraft = callback; return () => { onDraft = undefined; }; },
    },
  } });
  try {
    localStorage.removeItem('cortex.sidebar-folders');
    root.render(<AgentFixture open={(...args) => opens.push(args)} />); await wait();
    request!({ id: 'create', expiresAt: Date.now() + 5000, command: { provider: 'codex', action: 'create', cwd: '/fixture/mcp' } });
    const created = responses.at(-1) as any;
    check(created.ok && created.folder.cwd === '/fixture/mcp', 'mounted MCP hook must return persisted folder readback');
    request!({ id: 'expired', expiresAt: Date.now() - 1, command: { provider: 'codex', action: 'remove', folderId: created.folder.id } });
    check(responses.at(-1)?.ok === false && localStorage.getItem('cortex.sidebar-folders')?.includes(created.folder.id), 'expired commands must not mutate the sidebar');
    draft = { provider: 'codex', draft: true, cwd: '/fixture/mcp', sidebarFolderId: created.folder.id }; onDraft!(); await wait();
    check(opens.length === 1 && opens[0][1] === undefined && (opens[0][2] as any).sidebarFolderId === created.folder.id, 'same-provider draft must retain sidebar folder and editable cwd');
    draft = { provider: 'kimi', draft: true, cwd: '/fixture/other', sidebarFolderId: 'target' }; onDraft!(); await wait(); await wait();
    check(opens.length === 2 && opens[1][0] === 'kimi' && (opens[1][2] as any).initialCwd === '/fixture/other', 'cross-provider reset must preserve and open the draft exactly once');
    root.unmount();
    check(!request && !onDraft, 'unmount must remove both native listeners');
  } finally {
    try { root.unmount(); } catch { /* Already unmounted on success. */ }
    host.remove();
    Object.defineProperty(window, 'claudeSessions', { configurable: true, writable: true, value: previous });
    if (saved === null) localStorage.removeItem('cortex.sidebar-folders'); else localStorage.setItem('cortex.sidebar-folders', saved);
  }
}
