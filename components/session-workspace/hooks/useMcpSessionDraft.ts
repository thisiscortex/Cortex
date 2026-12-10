'use client';
import { useEffect, useRef, type MutableRefObject } from 'react';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';

type Draft = { provider: EngineKind; cwd?: string; sidebarFolderId?: string };

/** Retains the provider-reset ordering of the native blank-draft bridge. */
export function useMcpSessionDraft(provider: EngineKind, providerRef: MutableRefObject<EngineKind>,
  setProvider: (provider: EngineKind) => void, setTab: (tab: 'local') => void,
  skipAutomaticDraftProviderRef: MutableRefObject<EngineKind | null>,
  openAgentDraft: (provider: EngineKind, cwd?: string, options?: { initialCwd?: string; sidebarFolderId?: string }) => void) {
  const pendingRef = useRef<Draft | null>(null);
  useEffect(() => {
    const bridge = window.claudeSessions?.sessionOpen;
    if (!bridge?.takeDraft) return;
    const open = (target: Draft) => target.sidebarFolderId
      ? openAgentDraft(target.provider, undefined, { initialCwd: target.cwd, sidebarFolderId: target.sidebarFolderId })
      : openAgentDraft(target.provider, target.cwd);
    const take = () => { void bridge.takeDraft!().then(target => {
      if (!target || target.draft !== true || !ENGINE_KINDS.includes(target.provider)) return;
      setTab('local');
      if (providerRef.current === target.provider) open(target);
      else {
        pendingRef.current = target;
        skipAutomaticDraftProviderRef.current = target.provider;
        setProvider(target.provider);
      }
    }).catch(() => {}); };
    take(); return bridge.onDraft?.(take);
  }, [openAgentDraft, providerRef, setProvider, setTab, skipAutomaticDraftProviderRef]);
  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || pending.provider !== provider) return;
    pendingRef.current = null;
    if (pending.sidebarFolderId) openAgentDraft(pending.provider, undefined, { initialCwd: pending.cwd, sidebarFolderId: pending.sidebarFolderId });
    else openAgentDraft(pending.provider, pending.cwd);
  }, [openAgentDraft, provider]);
}
