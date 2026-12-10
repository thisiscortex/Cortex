import type { ProjectSession } from '@/lib/types';
import type { SessionForkLink } from '@/lib/session-fork/target-store';

export interface ForkRowInfo {
  /** The parent in this provider's list; a cross-provider parent cannot nest here. */
  readonly parentSessionId: string | null;
  readonly createdAt: number;
  /** Sidebar title; null keeps the session's own (renamed or parent unknown). */
  readonly title: string | null;
}

export type ForkInfoMap = ReadonlyMap<string, ForkRowInfo>;

export interface ForkRow<T> {
  readonly session: T;
  readonly depth: number;
  readonly hasForks: boolean;
  readonly forksCollapsed: boolean;
  /** Another fork of the same parent follows this row's subtree. */
  readonly branchContinues: boolean;
}

export const EMPTY_FORK_INFO: ForkInfoMap = new Map();
const FORK_SUFFIX = /\s\(fork(?: \d+)?\)$/;

/** `X (fork)`, never `X (fork) (fork)` for a fork of a fork. */
export function forkTitle(parentTitle: string, ordinal = 1): string {
  const base = parentTitle.replace(FORK_SUFFIX, '');
  return ordinal > 1 ? `${base} (fork ${ordinal})` : `${base} (fork)`;
}

function renamedByUser(session: ProjectSession, link?: SessionForkLink): boolean {
  return link?.userRenamed === true || !!session.contactName
    || (session.derivedTitle !== undefined && session.title !== session.derivedTitle);
}

/** Display-only: provider transcripts and stored names are never rewritten. */
export function buildForkInfo(
  links: readonly SessionForkLink[],
  sessions: readonly ProjectSession[],
  provider: string,
): ForkInfoMap {
  if (!links.length) return EMPTY_FORK_INFO;
  const byId = new Map(sessions.map((session) => [session.sessionId, session]));
  const linkByChild = new Map(links.map((link) => [link.childSessionId, link]));
  const ordinals = new Map<string, number>();
  const siblings = new Map<string, SessionForkLink[]>();
  for (const link of links) {
    const parentKey = `${link.parentProvider}\0${link.parentSessionId}`;
    siblings.set(parentKey, [...(siblings.get(parentKey) || []), link]);
  }
  for (const group of siblings.values()) {
    group.sort((left, right) => left.createdAt - right.createdAt || left.childSessionId.localeCompare(right.childSessionId));
    group.forEach((link, index) => ordinals.set(link.childSessionId, index + 1));
  }
  const displayTitle = (sessionId: string, seen: ReadonlySet<string>): string | null => {
    const session = byId.get(sessionId);
    if (!session) return null;
    const link = linkByChild.get(sessionId);
    if (renamedByUser(session, link) || !link || link.parentProvider !== provider || seen.has(link.parentSessionId)) {
      return session.contactName || session.title;
    }
    const parent = displayTitle(link.parentSessionId, new Set([...seen, sessionId]));
    return parent ? forkTitle(parent, ordinals.get(sessionId)) : session.title;
  };
  const info = new Map<string, ForkRowInfo>();
  for (const link of links) {
    const session = byId.get(link.childSessionId);
    if (!session) continue;
    const sameProvider = link.parentProvider === provider;
    const title = displayTitle(link.childSessionId, new Set());
    info.set(link.childSessionId, {
      parentSessionId: sameProvider ? link.parentSessionId : null,
      createdAt: link.createdAt,
      title: title && title !== session.title && !renamedByUser(session, link) ? title : null,
    });
  }
  return info;
}

/** Parents to expand so a just-opened fork is visible; a cycle ends the walk. */
export function forkAncestorIds(sessionId: string, info: ForkInfoMap): string[] {
  const ancestors: string[] = [];
  const seen = new Set([sessionId]);
  for (let id = info.get(sessionId)?.parentSessionId; id && !seen.has(id); id = info.get(id)?.parentSessionId) {
    seen.add(id);
    ancestors.push(id);
  }
  return ancestors;
}

/**
 * Pre-order rows for one project: forks directly under their parent, oldest
 * first. A family sits where its most recent member would, so a fork in use
 * keeps its place near the top. A fork whose parent is elsewhere stays a root.
 */
export function arrangeForkRows<T extends { readonly sessionId: string }>(
  sessions: readonly T[],
  info: ForkInfoMap,
  collapsedParents: ReadonlySet<string>,
): ForkRow<T>[] {
  const plain = (session: T): ForkRow<T> => ({ session, depth: 0, hasForks: false, forksCollapsed: false, branchContinues: false });
  if (!info.size) return sessions.map(plain);
  const byId = new Map(sessions.map((session) => [session.sessionId, session]));
  const parents = new Map<string, string>();
  for (const session of sessions) {
    const parentId = info.get(session.sessionId)?.parentSessionId;
    if (parentId && parentId !== session.sessionId && byId.has(parentId)) parents.set(session.sessionId, parentId);
  }
  // Receipts come from disk: a corrupt cycle must not hide or loop rows.
  for (const session of sessions) {
    const seen = new Set([session.sessionId]);
    let current = parents.get(session.sessionId);
    while (current && !seen.has(current)) {
      seen.add(current);
      current = parents.get(current);
    }
    if (current) parents.delete(session.sessionId);
  }
  const children = new Map<string, T[]>();
  for (const session of sessions) {
    const parentId = parents.get(session.sessionId);
    if (parentId) children.set(parentId, [...(children.get(parentId) || []), session]);
  }
  for (const group of children.values()) {
    group.sort((left, right) => (info.get(left.sessionId)?.createdAt ?? 0) - (info.get(right.sessionId)?.createdAt ?? 0)
      || left.sessionId.localeCompare(right.sessionId));
  }
  const rows: ForkRow<T>[] = [];
  const emit = (session: T, depth: number, branchContinues: boolean) => {
    const forks = children.get(session.sessionId) || [];
    const forksCollapsed = forks.length > 0 && collapsedParents.has(session.sessionId);
    rows.push({ session, depth, hasForks: forks.length > 0, forksCollapsed, branchContinues });
    if (!forksCollapsed) forks.forEach((fork, index) => emit(fork, depth + 1, index < forks.length - 1));
  };
  const emittedRoots = new Set<string>();
  for (const session of sessions) {
    let root = session.sessionId;
    for (let parent = parents.get(root); parent; parent = parents.get(root)) root = parent;
    if (emittedRoots.has(root)) continue;
    emittedRoots.add(root);
    emit(byId.get(root)!, 0, false);
  }
  return rows;
}
