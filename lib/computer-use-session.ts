import { createHash, randomUUID } from 'node:crypto';

// Persistent computer-use session state (PLAN.md step 1, Skydive shape).
//
// A session outlives a single turn: it caches the last accessibility tree
// and screenshot region hashes so repeat turns send diffs instead of full
// re-observations. Pure data plus small helpers; the engine owns lifecycle.

export interface AxNodeLike {
  id: string;
  children?: AxNodeLike[];
  [key: string]: unknown;
}

export interface AxTreeDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface RegionSnapshot {
  id: string;
  bytes: Uint8Array;
}

export interface ComputerUseSessionState {
  id: string;
  turn: number;
  ax: Map<string, string>;
  regions: Map<string, string>;
  lastFullTreeTurn: number;
}

export interface ObservationInput {
  axNodes?: readonly AxNodeLike[];
  regions?: readonly RegionSnapshot[];
}

export interface ObservationPlan {
  sendFullTree: boolean;
  diff: AxTreeDiff | null;
  changedRegions: string[];
  turn: number;
}

const MAX_AX_NODES = 5000;
const MAX_REGIONS = 64;

function fingerprintNode(node: AxNodeLike): string {
  const { children: _children, ...own } = node;
  const keys = Object.keys(own).sort();
  return JSON.stringify(keys.map((key) => [key, own[key]]));
}

export function flattenAxTree(nodes: readonly AxNodeLike[] | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!nodes) return out;
  const visit = (node: AxNodeLike | undefined | null): void => {
    if (!node || typeof node.id !== 'string' || node.id.length === 0) return;
    if (!out.has(node.id)) out.set(node.id, fingerprintNode(node));
    if (Array.isArray(node.children)) for (const child of node.children) visit(child);
  };
  for (const node of nodes) {
    visit(node);
    if (out.size >= MAX_AX_NODES) break;
  }
  return out;
}

export function diffAxSnapshots(previous: ReadonlyMap<string, string>, next: ReadonlyMap<string, string>): AxTreeDiff {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const [id, fingerprint] of next) {
    const old = previous.get(id);
    if (old === undefined) added.push(id);
    else if (old !== fingerprint) changed.push(id);
  }
  for (const id of previous.keys()) {
    if (!next.has(id)) removed.push(id);
  }
  added.sort();
  removed.sort();
  changed.sort();
  return { added, removed, changed };
}

export function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const MAX_DIFF_LINES = 200;

/**
 * Compact one-line-per-node rendering of an AX diff for the next turn's
 * prompt: `+ id` added, `- id` removed, `~ id` changed, `= r1,r2` regions
 * whose pixels changed. Bounded so a huge redraw cannot flood the turn.
 */
export function renderAxDiff(diff: AxTreeDiff | null, changedRegions: readonly string[] = []): string {
  const lines: string[] = [];
  if (diff) {
    for (const id of diff.added) lines.push(`+ ${id}`);
    for (const id of diff.removed) lines.push(`- ${id}`);
    for (const id of diff.changed) lines.push(`~ ${id}`);
  }
  const regions = [...changedRegions].sort();
  if (regions.length > 0) lines.push(`= ${regions.join(',')}`);
  if (lines.length > MAX_DIFF_LINES) {
    return `${lines.slice(0, MAX_DIFF_LINES).join('\n')}\n… +${lines.length - MAX_DIFF_LINES} more`;
  }
  return lines.join('\n');
}

export function createComputerUseSession(sessionId?: string): ComputerUseSessionState {
  return {
    id: typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : randomUUID(),
    turn: 0,
    ax: new Map(),
    regions: new Map(),
    lastFullTreeTurn: -1,
  };
}

function changedRegions(previous: ReadonlyMap<string, string>, regions: readonly RegionSnapshot[] | undefined): string[] {
  if (!regions) return [];
  const changed: string[] = [];
  const seen = new Set<string>();
  for (const region of regions) {
    if (!region || typeof region.id !== 'string' || region.id.length === 0) continue;
    if (seen.has(region.id)) continue;
    seen.add(region.id);
    if (previous.get(region.id) !== hashBytes(region.bytes)) changed.push(region.id);
  }
  changed.sort();
  return changed;
}

function storeBounded(target: Map<string, string>, entries: Iterable<readonly [string, string]>, limit: number): void {
  for (const [key, value] of entries) {
    if (!target.has(key) && target.size >= limit) {
      const oldest = target.keys().next();
      if (!oldest.done) target.delete(oldest.value);
    }
    target.set(key, value);
  }
}

/**
 * Record one turn's observation and decide what the next turn must send.
 * First turn and explicit refreshes send the full tree; otherwise the AX
 * diff plus changed region ids. Mutates and returns the session state.
 */
export function noteObservation(
  state: ComputerUseSessionState,
  observation: ObservationInput,
  options?: { forceFullTree?: boolean },
): ObservationPlan {
  const turn = state.turn;
  const sendFullTree = turn === 0 || options?.forceFullTree === true || observation.axNodes === undefined;
  const next = flattenAxTree(observation.axNodes);
  const diff = sendFullTree ? null : diffAxSnapshots(state.ax, next);
  const changed = changedRegions(state.regions, observation.regions);
  state.ax = next;
  storeBounded(
    state.regions,
    (observation.regions ?? []).map((region) => [region.id, hashBytes(region.bytes)] as const),
    MAX_REGIONS,
  );
  state.turn = turn + 1;
  if (sendFullTree) state.lastFullTreeTurn = turn;
  return { sendFullTree, diff, changedRegions: changed, turn };
}
