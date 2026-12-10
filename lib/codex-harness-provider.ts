import type { EngineKind } from '@/lib/engines/types';

export type CodexHarnessProvider = Extract<EngineKind, 'codex' | 'meta'>;

export function isCodexHarnessProvider(provider: unknown): provider is CodexHarnessProvider {
  return provider === 'codex' || provider === 'meta';
}

export function codexHarnessProviderLabel(provider: CodexHarnessProvider): string {
  return provider === 'meta' ? 'Meta' : 'Codex';
}
