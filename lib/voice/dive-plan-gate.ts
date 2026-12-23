// Dive (Skydive-style voice computer-use) plan gate: the Dive button opens
// only when the ChatGPT plan name contains "pro" (pro, prolite, promax, ...).
// The plan comes from the live quota snapshot (`account/rateLimits/read` →
// `plan_type`), never guessed. Anything else, including unknown/missing,
// fails closed: the button disables with a reason.
export type ChatGptPlan = string | null | undefined;

export function isDivePlanEligible(planType: ChatGptPlan): boolean {
  if (typeof planType !== 'string') return false;
  return planType.toLowerCase().includes('pro');
}

export type DiveBlockReason = 'plan' | 'permissions' | 'driver';

export const DIVE_PERMISSION_TARGETS = ['accessibility', 'screen-recording'] as const;
export type DivePermissionTarget = (typeof DIVE_PERMISSION_TARGETS)[number];

export function isDivePermissionTarget(value: unknown): value is DivePermissionTarget {
  return value === 'accessibility' || value === 'screen-recording';
}

/**
 * App-level probe identity for the permission endpoints. Screen Recording
 * and Accessibility belong to Cortex itself, not to any session, and the
 * bridge only signature-checks the key for these two reads — so when the
 * user clicks Dive with no session open, a fixed probe identity still
 * returns Cortex's real grant status instead of failing silently.
 */
export function diveProbeIdentity(provider: string, slug: string, sessionId: string): {
  provider: 'codex'; slug: string; sessionId: string;
} {
  return {
    provider: 'codex',
    slug: slug || 'dive',
    sessionId: sessionId || 'preflight',
  };
}

export interface DivePreflight {
  planEligible: boolean;
  platform: 'darwin' | 'win32' | 'unknown';
  accessibility: 'granted' | 'denied' | 'unknown';
  screenRecording: 'granted' | 'denied' | 'unknown';
  driverInstalled: boolean;
}

/**
 * Dive runs only with an eligible plan and the CUA driver installed. macOS
 * additionally requires both native grants; Windows has no equivalent grant
 * endpoints, so their `unknown` values must not make every click a no-op.
 * An unknown platform still fails closed. The
 * driver gate matters most: without it the MCP server advertises zero
 * computer tools while the system prompt still tells the model to drive —
 * the exact recipe for a turn that can only flail at the shell.
 */
export function resolveDiveBlock(preflight: DivePreflight): DiveBlockReason | null {
  if (!preflight.planEligible) return 'plan';
  if (preflight.platform === 'unknown') return 'permissions';
  if (preflight.platform === 'darwin'
    && (preflight.accessibility !== 'granted' || preflight.screenRecording !== 'granted')) return 'permissions';
  if (!preflight.driverInstalled) return 'driver';
  return null;
}
