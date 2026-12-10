import type { EngineKind } from './engines/types';

export const REA_APP_ID = 'rea';

/** Beta support stays on providers whose default tool path preserves approvals. */
export function reaSupportedForProvider(provider: EngineKind): boolean {
  return provider === 'claude' || provider === 'codex' || provider === 'meta' || provider === 'local';
}
