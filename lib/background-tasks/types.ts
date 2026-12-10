import type { EngineKind } from '../engines/types';

/**
 * Which providers expose session-owned background tasks. Claude Code records
 * every backgrounded shell/agent in its transcript and reports completion as a
 * `<task-notification>`. Codex records a unified exec process that outlived its
 * yield in the rollout and serves the running ones through its app-server
 * (`thread/backgroundTerminals/*`). The other CLIs have no comparable record.
 */
export const BACKGROUND_TASK_SUPPORT = {
  claude: true,
  codex: true,
  meta: false,
  local: false,
  antigravity: false,
  grok: false,
  kimi: false,
} as const satisfies Record<EngineKind, boolean>;

export type BackgroundTaskProvider = {
  [Provider in EngineKind]: typeof BACKGROUND_TASK_SUPPORT[Provider] extends true ? Provider : never
}[EngineKind];

export function isBackgroundTaskProvider(provider: unknown): provider is BackgroundTaskProvider {
  return typeof provider === 'string' && Object.prototype.hasOwnProperty.call(BACKGROUND_TASK_SUPPORT, provider)
    && BACKGROUND_TASK_SUPPORT[provider as EngineKind];
}

export type BackgroundTaskKind = 'shell' | 'agent' | 'other';

/**
 * `ended`: the transcript never recorded a completion and nothing is running
 * any more — the owning Claude Code or Codex app-server process exited first.
 */
export type BackgroundTaskStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'ended';

/** Renderer-safe task row. The output file path stays on the server. */
export interface BackgroundTask {
  id: string;
  kind: BackgroundTaskKind;
  description: string;
  command?: string;
  status: BackgroundTaskStatus;
  startedAt?: number;
  endedAt?: number;
  summary?: string;
  /** True when the user stopped it from Cortex. */
  stoppedByUser?: boolean;
  canStop: boolean;
  hasOutput: boolean;
}

export interface BackgroundTaskOutput {
  text: string;
  truncated: boolean;
}
