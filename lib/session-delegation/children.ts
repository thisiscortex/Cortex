import type { PermissionMode } from '@/lib/engines/types';

/**
 * Delegated subagents that are running right now. A subagent's Cortex MCP is
 * minted for its own turn id (never the parent's session), so everything it
 * does is attributed to, and limited as, a subagent: this registry is how the
 * host routes recognise one.
 */
export interface DelegatedChild {
  /** The child's own turn id. Also its capability session id. */
  turnId: string;
  /** The parent turn the whole tree answers to; approvals are shown on it. */
  rootTurnId: string;
  /** 1 for a task of the parent turn, 2 for a task of a level-1 subagent. */
  depth: number;
  cwd: string;
  origin: string;
  permissionMode: PermissionMode;
  isActive: () => boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexDelegatedChildren: Map<string, DelegatedChild> | undefined;
}
const children = globalThis.__cortexDelegatedChildren ??= new Map<string, DelegatedChild>();

export function registerDelegatedChild(child: DelegatedChild): void { children.set(child.turnId, child); }
export function unregisterDelegatedChild(turnId: string): void { children.delete(turnId); }
export function delegatedChild(turnId: string | null | undefined): DelegatedChild | null {
  return turnId ? children.get(turnId) ?? null : null;
}
/** Whether a capability session id belongs to a running subagent. */
export function isDelegatedChildSession(sessionId: string | null | undefined): boolean {
  return !!sessionId && children.has(sessionId);
}

/**
 * Cortex tools a subagent may call: reads, plus nested delegation (further
 * limited by depth and the per-tree budget). Everything that changes the user's
 * sessions, folders, CLIs, or starts a Council stays with the parent turn.
 */
export const SUBAGENT_CORTEX_TOOLS: ReadonlySet<string> = new Set([
  'brain_list', 'brain_read', 'brain_avatar_get', 'brain_selection_get', 'brain_preferences_get', 'brain_build_status',
  'knowledge_search', 'knowledge_neighbors', 'knowledge_graph_status',
  'usage_summary', 'usage_sessions', 'quota_status',
  'provider_cli_status', 'tooling_inventory', 'folder_list', 'cortex_update_status', 'council_preview',
]);
export const SUBAGENT_DELEGATION_TOOLS: ReadonlySet<string> = new Set([
  'session_delegate_start', 'session_delegate_wait', 'session_delegate_read', 'session_delegate_cancel',
]);

export function __resetDelegatedChildrenForTest(): void { children.clear(); }
