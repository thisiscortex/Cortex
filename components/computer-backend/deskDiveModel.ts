/** Pure view model for the DeskDive controls (no React, no window access). */

export type Grant = 'granted' | 'denied' | 'unknown';

export interface DeskDiveSetup {
  binary: { ok: boolean; version: string | null; problems: string[] };
  /** Cortex's own macOS grants; null off macOS or when the probe is unavailable. */
  permissions: { accessibility?: string; screenRecording?: string } | null;
  doctor: { inputMonitoring?: { ok: boolean }; inputInjection?: { ok: boolean } } | null;
}

export interface DeskDiveSessionState {
  running: boolean;
  busy?: boolean;
  /** ready | running | paused | reviewing | terminated, from DeskDive's own session state. */
  state?: string;
}

export type DeskDiveStatus = 'unavailable' | 'needs_permissions' | 'paused' | 'reviewing' | 'stopped' | 'ready';

export interface DeskDiveGrants {
  screenRecording: Grant;
  accessibility: Grant;
  inputMonitoring: Grant;
}

function grant(value: unknown): Grant {
  return value === 'granted' ? 'granted' : value === 'denied' ? 'denied' : 'unknown';
}

export function grantsFrom(setup: DeskDiveSetup | null): DeskDiveGrants {
  const monitoring = setup?.doctor?.inputMonitoring;
  return {
    screenRecording: grant(setup?.permissions?.screenRecording),
    accessibility: grant(setup?.permissions?.accessibility),
    inputMonitoring: monitoring ? (monitoring.ok ? 'granted' : 'denied') : 'unknown',
  };
}

/**
 * Paused/stopped win over everything: they are what the user must act on right
 * now. A grant only blocks when it is known to be denied; `unknown` never does,
 * because the probes fail to unknown whenever Electron cannot answer.
 */
export function deskDiveStatus(setup: DeskDiveSetup | null, session: DeskDiveSessionState | null): DeskDiveStatus {
  if (session?.running && session.state === 'paused') return 'paused';
  // DeskDive's destructive-action gate: only a physical click on its overlay clears it.
  if (session?.running && session.state === 'reviewing') return 'reviewing';
  if (session?.running && session.state === 'terminated') return 'stopped';
  if (setup && !setup.binary.ok) return 'unavailable';
  const grants = grantsFrom(setup);
  if (Object.values(grants).includes('denied')) return 'needs_permissions';
  return 'ready';
}

/** DeskDive needs a provider that reads images; this mirrors effectiveComputerBackend. */
export function providerSupportsDeskDive(provider: string | undefined): boolean {
  return provider === 'claude' || provider === 'codex';
}
