import type { EngineKind } from '../engines/types';

/**
 * Claude Remote Control: Cortex supervises `claude remote-control`, the Claude
 * Code CLI's server mode. The CLI registers this machine as an environment on
 * the user's claude.ai account (the same environments bridge Claude Desktop
 * uses), so sessions can be started and driven from claude.ai/code or the
 * Claude mobile app while they run here. Cortex adds no backend of its own.
 */

/** `--spawn` value. `session` (single-session, exits with it) is deliberately not offered. */
export const REMOTE_CONTROL_SPAWN_MODES = ['same-dir', 'worktree'] as const;
export type RemoteControlSpawnMode = typeof REMOTE_CONTROL_SPAWN_MODES[number];

/**
 * `--permission-mode` for spawned sessions. `bypassPermissions`, `dontAsk` and
 * `auto` are left out on purpose: a session driven from another device should
 * never run tools unattended by default from a Cortex toggle.
 */
export const REMOTE_CONTROL_PERMISSION_MODES = ['default', 'acceptEdits', 'plan'] as const;
export type RemoteControlPermissionMode = typeof REMOTE_CONTROL_PERMISSION_MODES[number];

export interface RemoteControlConfig {
  /** Persisted intent. When true, Cortex starts the server on boot and restarts it after a crash. */
  enabled: boolean;
  /** Absolute directory the server runs in; spawned sessions work here. */
  directory: string | null;
  spawnMode: RemoteControlSpawnMode;
  permissionMode: RemoteControlPermissionMode;
}

export type RemoteControlPhase =
  | 'stopped'
  /** Process started, not yet registered. */
  | 'connecting'
  /** Registered: visible on claude.ai/code. */
  | 'ready'
  /** The CLI is waiting on a yes/no question (first-run consent, folder trust). */
  | 'awaiting_confirmation'
  /** Waiting before an automatic restart. */
  | 'restarting'
  | 'error';

/** Errors the UI can explain and that a restart cannot fix. */
export type RemoteControlErrorCode =
  | 'not_logged_in'
  | 'subscription_required'
  | 'claude_not_installed'
  | 'directory_missing'
  | 'pty_unavailable'
  /** The user answered No to the CLI's consent or trust question. */
  | 'declined'
  | 'exited';

export interface RemoteControlStatus {
  config: RemoteControlConfig;
  phase: RemoteControlPhase;
  pid: number | null;
  /** The `claude.ai/code?environment=…` link the CLI printed once registered. */
  environmentUrl: string | null;
  /** e.g. "Cortex-AI · main" from the CLI's Ready line. */
  label: string | null;
  /** e.g. "0/32" active/maximum sessions. */
  capacity: string | null;
  /** Present while phase is `awaiting_confirmation`: the question as the CLI printed it. */
  prompt: string[] | null;
  errorCode: RemoteControlErrorCode | null;
  error: string | null;
  /** Epoch ms of the next automatic restart while phase is `restarting`. */
  restartAt: number | null;
  /** Recent cleaned CLI output, newest last. */
  log: string[];
}

/** Providers whose local sessions can be shared to claude.ai with Remote Control. */
const SESSION_REMOTE_CONTROL: Record<EngineKind, boolean> = {
  claude: true, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false,
};

export function supportsSessionRemoteControl(provider: EngineKind | undefined | null): boolean {
  return !!provider && SESSION_REMOTE_CONTROL[provider];
}

export type SessionRemoteControlPhase =
  | 'off'
  | 'connecting'
  /** The session is live on claude.ai/code and in the Claude mobile app. */
  | 'active'
  | 'awaiting_confirmation'
  | 'stopping'
  | 'error';

export interface SessionRemoteControlStatus {
  sessionId: string;
  phase: SessionRemoteControlPhase;
  /** claude.ai/code/session_… link for this session once active. */
  sessionUrl: string | null;
  prompt: string[] | null;
  errorCode: RemoteControlErrorCode | null;
  error: string | null;
  /** Recent cleaned CLI screen output, newest last, for diagnosis. */
  log: string[];
}
