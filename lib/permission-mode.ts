import type { PermissionMode } from './engines/types';

export const PERMISSION_MODES = ['default', 'plan', 'approve-all', 'full'] as const satisfies readonly PermissionMode[];

export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === 'string' && (PERMISSION_MODES as readonly string[]).includes(value);
}

export function normalizePermissionMode(value: unknown, fallback: PermissionMode = 'default'): PermissionMode {
  return isPermissionMode(value) ? value : fallback;
}

export function permissionModeSkipsApprovals(mode: PermissionMode | undefined): boolean {
  return mode === 'approve-all' || mode === 'full';
}

/**
 * Whether a provider may resolve approvals itself instead of asking Cortex.
 * Approve all must still ask: the approval registry answers every request
 * with allow_always, whereas Codex's "never" policy declines approval-gated
 * MCP tools (such as browser_navigate) outright. Only Full access skips it.
 */
export function permissionModeSkipsApprovalRequests(mode: PermissionMode | undefined): boolean {
  return mode === 'full';
}

export function permissionModeLabel(mode: PermissionMode): string {
  if (mode === 'plan') return 'Plan';
  if (mode === 'approve-all') return 'Approve all';
  if (mode === 'full') return 'Full access';
  return 'Default permissions';
}
