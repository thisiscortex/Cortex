import fs from 'fs';
import path from 'path';
import type { EngineKind } from '@/lib/engines/types';
import { STATE_DIR } from '@/lib/paths';

/**
 * Ownership records for Codex turns this Cortex process started.
 *
 * A rollout only marks a turn as finished when Codex itself writes
 * `task_complete`/`turn_aborted`. If the Cortex process driving the turn dies
 * first (crash, quit, or a hard kill), that terminal row is never written and
 * the session looks "active in another client" to every later reader. These
 * claims let the rollout reader tell a turn that is genuinely still running
 * from one whose owner is gone.
 */
const CLAIMS_FILE = path.join(STATE_DIR, '.codex-turn-claims.json');
// A claim outliving this window is treated as junk even if its pid still
// resolves, which keeps pid reuse from pinning a session open indefinitely.
const CLAIM_MAX_AGE_MS = 12 * 60 * 60 * 1000;

interface TurnClaim {
  pid: number;
  startedAt: number;
}

export interface CodexTurnClaim {
  ownerAlive: boolean;
  startedAt: number;
}

export type CodexHarnessClaimProvider = Extract<EngineKind, 'codex' | 'meta' | 'local'>;

function claimKey(provider: CodexHarnessClaimProvider, sessionId: string): string {
  // Preserve the original Codex key shape so existing ownership records keep
  // working after upgrade. Isolated harnesses must be namespaced: session UUIDs
  // are external identifiers and may not be assumed globally unique.
  return provider === 'codex' ? sessionId : `${provider}:${sessionId}`;
}

function readClaims(): Record<string, TurnClaim> {
  try {
    const parsed = JSON.parse(fs.readFileSync(CLAIMS_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    // A missing or corrupt claims file only costs us the liveness hint; the
    // rollout's own lease still bounds how long a stale turn can block.
    return {};
  }
}

function writeClaims(claims: Record<string, TurnClaim>): void {
  const tmp = `${CLAIMS_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(claims), { mode: 0o600 });
    fs.renameSync(tmp, CLAIMS_FILE);
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* nothing to clean up */ }
  }
}

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    // EPERM means the pid exists but belongs to another user.
    return error?.code === 'EPERM';
  }
}

function usable(claim: TurnClaim | undefined, now: number): claim is TurnClaim {
  return !!claim && now - claim.startedAt < CLAIM_MAX_AGE_MS;
}

/** Drop claims whose owner exited or that aged out, so the file stays small. */
function prune(claims: Record<string, TurnClaim>, now: number): Record<string, TurnClaim> {
  const kept: Record<string, TurnClaim> = {};
  for (const [sessionId, claim] of Object.entries(claims)) {
    if (usable(claim, now) && processAlive(claim.pid)) kept[sessionId] = claim;
  }
  return kept;
}

export function claimCodexHarnessTurn(provider: CodexHarnessClaimProvider, sessionId: string): void {
  if (!sessionId) return;
  const now = Date.now();
  const claims = prune(readClaims(), now);
  claims[claimKey(provider, sessionId)] = { pid: process.pid, startedAt: now };
  writeClaims(claims);
}

export function releaseCodexHarnessTurn(provider: CodexHarnessClaimProvider, sessionId: string): void {
  if (!sessionId) return;
  const claims = readClaims();
  const key = claimKey(provider, sessionId);
  if (!(key in claims)) return;
  delete claims[key];
  writeClaims(prune(claims, Date.now()));
}

/**
 * The claim for a session, or null when Cortex never recorded one — that is the
 * normal case for turns started by a different Codex client (the CLI, the
 * ChatGPT app, or an older Cortex build).
 */
export function codexHarnessTurnClaim(provider: CodexHarnessClaimProvider, sessionId: string): CodexTurnClaim | null {
  if (!sessionId) return null;
  const claim = readClaims()[claimKey(provider, sessionId)];
  const now = Date.now();
  if (!usable(claim, now)) return null;
  return { ownerAlive: processAlive(claim.pid), startedAt: claim.startedAt };
}

// Compatibility exports for the normal Codex store and its existing verifier.
export function claimCodexTurn(sessionId: string): void {
  claimCodexHarnessTurn('codex', sessionId);
}

export function releaseCodexTurn(sessionId: string): void {
  releaseCodexHarnessTurn('codex', sessionId);
}

export function codexTurnClaim(sessionId: string): CodexTurnClaim | null {
  return codexHarnessTurnClaim('codex', sessionId);
}
