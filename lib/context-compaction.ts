import type { EngineKind } from './engines/types';

export interface ContextCapability {
  manual: boolean;
  automatic: boolean;
  unsupportedReason?: string;
}

// Keep this total over EngineKind. Provider engines may still return a more
// precise runtime error, but the UI/API never has to infer support from a
// provider-name chain.
export const CONTEXT_CAPABILITIES: Record<EngineKind, ContextCapability> = {
  claude: { manual: true, automatic: true },
  codex: { manual: true, automatic: true },
  // The app-server exposes the same compaction RPC for Meta's Responses
  // provider. The engine still reports a runtime error if a specific installed
  // app-server version cannot execute it.
  meta: { manual: true, automatic: true },
  local: { manual: true, automatic: true },
  antigravity: {
    manual: false,
    automatic: false,
    unsupportedReason: 'Antigravity does not expose a verified context-compaction command.',
  },
  grok: { manual: true, automatic: true },
  kimi: { manual: true, automatic: true },
};

export function contextCapability(provider: EngineKind): ContextCapability {
  return CONTEXT_CAPABILITIES[provider];
}

export function contextOperationKey(provider: EngineKind, sessionId: string): string {
  return `${provider}:${sessionId}`;
}
