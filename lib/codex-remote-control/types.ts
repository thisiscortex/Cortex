/**
 * Codex Remote Control: Cortex drives the Codex CLI's own app-server daemon
 * (`codex remote-control start`), which registers this machine as an
 * environment on the user's ChatGPT account. The ChatGPT mobile app pairs with
 * it and lists, opens and continues every local Codex thread. Cortex adds no
 * backend of its own.
 *
 * Unlike Claude Remote Control this is machine-level, not per-session: one
 * daemon per CODEX_HOME serves every thread, and the phone sees all of them.
 */

/** The daemon's own connection state for its remote-control link. */
export type CodexRemoteControlConnection = 'disabled' | 'connecting' | 'connected' | 'errored';

export type CodexRemoteControlPhase =
  /** Remote control is off (the daemon may still run for other clients). */
  | 'off'
  /** Turned on; the daemon is starting or registering with ChatGPT. */
  | 'connecting'
  /** Registered: the ChatGPT app can pair and drive this machine. */
  | 'connected'
  | 'error';

/** Errors the UI can explain. */
export type CodexRemoteControlErrorCode =
  | 'codex_not_installed'
  | 'command_failed'
  | 'socket_unavailable'
  | 'remote_errored';

/** A device paired with this machine (from `remoteControl/client/list`). */
export interface CodexRemoteControlClient {
  clientId: string;
  displayName: string | null;
  deviceType: string | null;
  platform: string | null;
  appVersion: string | null;
  /** Epoch seconds. */
  lastSeenAt: number | null;
}

export interface CodexRemoteControlStatus {
  phase: CodexRemoteControlPhase;
  /** Persisted intent in the daemon's own settings (`remoteControlEnabled`). */
  enabled: boolean;
  daemonRunning: boolean;
  connection: CodexRemoteControlConnection | null;
  /** e.g. "Alexs-Mac-mini.local", the name the ChatGPT app shows. */
  serverName: string | null;
  environmentId: string | null;
  /** CLI and running daemon versions; they differ after the daemon auto-updates. */
  cliVersion: string | null;
  daemonVersion: string | null;
  clients: CodexRemoteControlClient[];
  errorCode: CodexRemoteControlErrorCode | null;
  error: string | null;
}

/**
 * A short-lived pairing offer. The manual code is a credential: it is shown to
 * the user once and never logged or persisted.
 */
export interface CodexRemoteControlPairing {
  manualPairingCode: string | null;
  /** Epoch seconds. */
  expiresAt: number;
  claimed: boolean;
}
