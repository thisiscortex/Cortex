import type { EngineKind } from './engines/types';
import type { ActiveSessionActivity } from './session-activity';

interface SessionTurnOwner {
  provider: EngineKind;
  sessionId: string;
  ownerId: string;
  acquiredAt: number;
  processId?: number;
}

export interface SessionTurnLease {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly ownerId: string;
  /** Atomically move a fresh-session lease onto the provider's canonical id. */
  moveTo(sessionId: string): boolean;
  release(): void;
}

export interface SessionTurnQuarantine {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly ownerId: string;
  readonly processId?: number;
  release(): void;
}

declare global {
  // Next route entry points can load separate copies of this module. The gate
  // must still serialize voice and typed turns in one server process.
  // eslint-disable-next-line no-var
  var __cortexSessionTurnOwners: Map<string, SessionTurnOwner> | undefined;
  // eslint-disable-next-line no-var
  var __cortexSessionTurnQuarantines: Map<string, Set<SessionTurnOwner>> | undefined;
}

const owners = globalThis.__cortexSessionTurnOwners || new Map<string, SessionTurnOwner>();
globalThis.__cortexSessionTurnOwners = owners;
const quarantines = globalThis.__cortexSessionTurnQuarantines
  || new Map<string, Set<SessionTurnOwner>>();
globalThis.__cortexSessionTurnQuarantines = quarantines;

function turnKey(provider: EngineKind, sessionId: string): string {
  return JSON.stringify([provider, sessionId]);
}

/**
 * Atomically claim one provider-owned durable session for a turn. This is a
 * rejection gate, not a queue: UI requests get an immediate in-band conflict,
 * while realtime speech can acknowledge that the executor is already busy.
 */
export function tryAcquireSessionTurn(
  provider: EngineKind,
  sessionId: string,
  ownerId: string,
): SessionTurnLease | null {
  const key = turnKey(provider, sessionId);
  if (owners.has(key)) return null;
  const entries = quarantines.get(key);
  if (entries) {
    for (const quarantine of entries) {
      if (!quarantine.ownerId.startsWith('realtime-native-shutdown:')) continue;
      if (!quarantine.processId) {
        // No pid was ever recorded, so there is no process this could be
        // protecting against. Holding it would be a permanent block with
        // nothing to re-verify — the exact failure this recovery exists to end.
        entries.delete(quarantine);
        continue;
      }
      try {
        process.kill(-quarantine.processId, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') entries.delete(quarantine);
      }
    }
    if (entries.size === 0 && quarantines.get(key) === entries) quarantines.delete(key);
  }
  if ((quarantines.get(key)?.size || 0) > 0) return null;
  const owner: SessionTurnOwner = { provider, sessionId, ownerId, acquiredAt: Date.now() };
  let currentKey = key;
  owners.set(currentKey, owner);
  let released = false;
  return {
    provider,
    get sessionId() { return owner.sessionId; },
    ownerId,
    moveTo(nextSessionId) {
      if (released || !nextSessionId) return false;
      const nextKey = turnKey(provider, nextSessionId);
      if (nextKey === currentKey) return true;
      if (owners.has(nextKey) || (quarantines.get(nextKey)?.size || 0) > 0) return false;
      if (owners.get(currentKey) !== owner) return false;
      owners.delete(currentKey);
      owner.sessionId = nextSessionId;
      owners.set(nextKey, owner);
      currentKey = nextKey;
      return true;
    },
    release() {
      if (released) return;
      released = true;
      if (owners.get(currentKey) === owner) owners.delete(currentKey);
    },
  };
}

/** Block new owners without stealing the lease from a turn that already won a
 * race. Native realtime uses this while interrupting an unsafe colliding turn;
 * the incumbent may finish, but no third writer can enter the gap. */
export function quarantineSessionTurn(
  provider: EngineKind,
  sessionId: string,
  ownerId: string,
  processId?: number,
): SessionTurnQuarantine {
  const key = turnKey(provider, sessionId);
  const quarantine: SessionTurnOwner = {
    provider,
    sessionId,
    ownerId,
    acquiredAt: Date.now(),
    ...(processId ? { processId } : {}),
  };
  const entries = quarantines.get(key) || new Set<SessionTurnOwner>();
  entries.add(quarantine);
  quarantines.set(key, entries);
  let released = false;
  return {
    provider,
    sessionId,
    ownerId,
    processId,
    release() {
      if (released) return;
      released = true;
      entries.delete(quarantine);
      if (entries.size === 0 && quarantines.get(key) === entries) quarantines.delete(key);
    },
  };
}

export function isSessionTurnQuarantined(provider: EngineKind, sessionId: string): boolean {
  return (quarantines.get(turnKey(provider, sessionId))?.size || 0) > 0;
}

export function isSessionTurnShutdownQuarantined(provider: EngineKind, sessionId: string): boolean {
  return [...(quarantines.get(turnKey(provider, sessionId)) || [])]
    .some((entry) => entry.ownerId.startsWith('realtime-native-shutdown:'));
}

export function sessionTurnOwner(
  provider: EngineKind,
  sessionId: string,
): { ownerId: string; acquiredAt: number } | null {
  const owner = owners.get(turnKey(provider, sessionId));
  return owner ? { ...owner } : null;
}

/** Active durable owners in insertion/acquisition order, without control data. */
export function activeSessionActivitySnapshot(): ActiveSessionActivity[] {
  return [...owners.values()].map(({ provider, sessionId, acquiredAt }) => ({
    provider,
    sessionId,
    startedAt: acquiredAt,
  }));
}

export function hasSessionTurnForProvider(provider: EngineKind): boolean {
  for (const owner of owners.values()) {
    if (owner.provider === provider) return true;
  }
  for (const entries of quarantines.values()) {
    for (const quarantine of entries) {
      if (quarantine.provider === provider) return true;
    }
  }
  return false;
}
