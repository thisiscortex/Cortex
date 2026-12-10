import type { EngineKind } from '@/lib/engines/types';

const PROVIDERS = new Set<EngineKind>(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);

export function mobileEmulatorSessionOwner(provider: EngineKind, sessionId: string): string {
  if (!PROVIDERS.has(provider) || typeof sessionId !== 'string' || !sessionId || sessionId.length > 512) {
    throw new Error('Invalid mobile emulator session owner.');
  }
  return `session:${provider}:${encodeURIComponent(sessionId)}`;
}

export function mobileEmulatorDraftOwner(provider: EngineKind): string {
  if (!PROVIDERS.has(provider)) throw new Error('Invalid mobile emulator draft owner.');
  return `draft:${provider}`;
}
