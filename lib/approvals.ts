import fs from 'fs';
import path from 'path';
import { SETTINGS_FILE } from './paths';

type ApprovalStore = Record<string, string[]>;

let approvalsFile = path.join(path.dirname(SETTINGS_FILE), 'approvals.json');

/** Test-only path override; production code never calls this. */
export function setApprovalsFileForTests(filePath: string | null): void {
  if (filePath !== null) approvalsFile = filePath;
  cachedStore = null;
}

let cachedStore: { revision: string; store: ApprovalStore } | null = null;
let storeReadCount = 0;

/** Test-only filesystem-read counter; production code never calls this. */
export function approvalsStoreReadsForTests(): number {
  return storeReadCount;
}

function statRevision(): string | null {
  try {
    const stat = fs.statSync(approvalsFile);
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
  } catch {
    return null;
  }
}

function loadStore(): ApprovalStore {
  const revision = statRevision();
  // Unreadable or missing file: fail closed and never cache the miss, so a
  // later write is picked up without waiting out any TTL.
  if (revision === null) {
    cachedStore = null;
    return {};
  }
  if (cachedStore && cachedStore.revision === revision) return cachedStore.store;
  let store: ApprovalStore;
  try {
    storeReadCount += 1;
    const raw = JSON.parse(fs.readFileSync(approvalsFile, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: ApprovalStore = {};
    for (const [sessionId, signatures] of Object.entries(raw)) {
      if (!Array.isArray(signatures)) continue;
      out[sessionId] = signatures.filter((s): s is string => typeof s === 'string');
    }
    store = out;
  } catch {
    return {};
  }
  cachedStore = { revision, store };
  return store;
}

function saveStore(store: ApprovalStore): void {
  fs.writeFileSync(approvalsFile, JSON.stringify(store, null, 2));
  // Write-through: the reader in this process must see its own write even if
  // the filesystem timestamp granularity would otherwise alias the revision.
  const revision = statRevision();
  cachedStore = revision === null ? null : { revision, store };
}

/** Test-only cache reset; production code never calls this. */
export function resetApprovalsCacheForTests(): void {
  cachedStore = null;
}

export function isAllowed(sessionId: string, signature: string): boolean {
  return loadStore()[sessionId]?.includes(signature) === true;
}

export function remember(sessionId: string, signature: string): void {
  const store = loadStore();
  const current = new Set(store[sessionId] || []);
  current.add(signature);
  store[sessionId] = Array.from(current).sort();
  saveStore(store);
}

export function clearRememberedApprovals(sessionId: string): void {
  const store = loadStore();
  if (!(sessionId in store)) return;
  delete store[sessionId];
  saveStore(store);
}

export function adoptRememberedApprovals(fromSessionId: string, toSessionId: string): void {
  if (!fromSessionId || !toSessionId || fromSessionId === toSessionId) return;
  const store = loadStore();
  const source = store[fromSessionId] || [];
  if (!source.length) return;
  store[toSessionId] = Array.from(new Set([...(store[toSessionId] || []), ...source])).sort();
  delete store[fromSessionId];
  saveStore(store);
}
