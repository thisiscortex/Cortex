import type { EngineKind } from './engines/types';

/** Provider history capabilities; these never grant child send/Stop control. */
export const SUBAGENT_SUPPORT = {
  claude: { registry: true, inheritedContext: false, nestedRegistry: false },
  codex: { registry: true, inheritedContext: true, nestedRegistry: true },
  meta: { registry: true, inheritedContext: false, nestedRegistry: false },
  local: { registry: false, inheritedContext: false, nestedRegistry: false },
  antigravity: { registry: false, inheritedContext: false, nestedRegistry: false },
  grok: { registry: false, inheritedContext: false, nestedRegistry: false },
  kimi: { registry: false, inheritedContext: false, nestedRegistry: false },
} as const satisfies Record<EngineKind, { registry: boolean; inheritedContext: boolean; nestedRegistry: boolean }>;

export type SubagentProvider = {
  [Provider in EngineKind]: typeof SUBAGENT_SUPPORT[Provider]['registry'] extends true ? Provider : never
}[EngineKind];

export function isSubagentProvider(provider: unknown): provider is SubagentProvider {
  return typeof provider === 'string' && Object.prototype.hasOwnProperty.call(SUBAGENT_SUPPORT, provider)
    && SUBAGENT_SUPPORT[provider as EngineKind].registry;
}
