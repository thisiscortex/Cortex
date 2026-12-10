import type { PendingApproval } from './types';

/**
 * A pending card that asks permission for an action (command, file change or
 * tool call). Questions and plan reviews are excluded: a typed message is a
 * legitimate way to answer or redirect those.
 */
export function isPermissionCard(approval: PendingApproval | null): boolean {
  return approval?.kind === 'command' || approval?.kind === 'file' || approval?.kind === 'tool';
}
