import type { SessionTurnLease, SessionTurnQuarantine } from '@/lib/session-turn-gate';
import { quarantineSessionTurn, tryAcquireSessionTurn } from '@/lib/session-turn-gate';

export type NativeRealtimeTurnStart = 'owned' | 'duplicate' | 'collision' | 'fatal-collision';

/**
 * Coordinates a native Codex realtime child with ordinary typed/context turns.
 * The startup lease protects thread resume/creation and SDP arming. It is then
 * released while the call is idle, or promoted to the first delegated turn if
 * a handoff arrives before arming finishes.
 */
export class NativeRealtimeTurnGate {
  private lease: SessionTurnLease | null;
  private leaseKind: 'startup' | 'turn' | null;
  private turnId: string | null = null;
  private handoffCollision = false;
  private quarantine: SessionTurnQuarantine | null = null;

  private constructor(
    private readonly sessionId: string,
    private readonly ownerPrefix: string,
    startupLease: SessionTurnLease,
  ) {
    this.lease = startupLease;
    this.leaseKind = 'startup';
  }

  static claimStartup(sessionId: string, ownerPrefix: string): NativeRealtimeTurnGate | null {
    const startupLease = tryAcquireSessionTurn(
      'codex',
      sessionId,
      `${ownerPrefix}:startup`,
    );
    return startupLease
      ? new NativeRealtimeTurnGate(sessionId, ownerPrefix, startupLease)
      : null;
  }

  /** Claim at the earliest measured handoff boundary, before `turn/started`. */
  handoff(handoffId: string): boolean {
    if (this.handoffCollision) return false;
    if (this.lease) {
      if (this.leaseKind === 'startup') this.leaseKind = 'turn';
      // A second handoff may be a duplicate view of the active native turn.
      // The authoritative turn id arrives next and decides collision vs dedupe.
      return true;
    }
    const lease = tryAcquireSessionTurn(
      'codex',
      this.sessionId,
      `${this.ownerPrefix}:handoff:${handoffId || 'pending'}`,
    );
    if (!lease) {
      // Latch the earliest measured collision. Even if the foreign typed turn
      // releases before `turn/started`, the native turn may already have begun
      // during overlap and must still be interrupted.
      this.handoffCollision = true;
      this.ensureQuarantine(handoffId || 'pending');
      return false;
    }
    this.lease = lease;
    this.leaseKind = 'turn';
    this.turnId = null;
    return true;
  }

  hasPendingHandoff(): boolean {
    return (this.leaseKind === 'turn' && this.turnId === null) || this.handoffCollision;
  }

  /** Release a handoff that never produced a provider turn. */
  releasePendingHandoff(): void {
    if (this.leaseKind === 'turn' && this.turnId === null) this.release();
    this.handoffCollision = false;
    this.quarantine?.release();
    this.quarantine = null;
  }

  turnStarted(turnId: string): NativeRealtimeTurnStart {
    if (!turnId) return 'fatal-collision';
    if (this.handoffCollision) {
      if (this.turnId === null) {
        this.turnId = turnId;
        return 'collision';
      }
      return this.turnId === turnId ? 'collision' : 'fatal-collision';
    }
    if (this.lease) {
      if (this.leaseKind === 'startup') this.leaseKind = 'turn';
      if (this.turnId === null) {
        this.turnId = turnId;
        return 'owned';
      }
      // A second distinct native provider turn while the first still owns the
      // durable thread cannot be quarantined independently with this one-turn
      // state machine. The caller must close the dedicated child immediately.
      return this.turnId === turnId ? 'duplicate' : 'fatal-collision';
    }
    const lease = tryAcquireSessionTurn(
      'codex',
      this.sessionId,
      `${this.ownerPrefix}:turn:${turnId}`,
    );
    if (!lease) {
      this.handoffCollision = true;
      this.ensureQuarantine(turnId);
      return 'collision';
    }
    this.lease = lease;
    this.leaseKind = 'turn';
    this.turnId = turnId;
    return 'owned';
  }

  turnCompleted(turnId: string): void {
    // A missing or different id is not proof that the owned provider turn is
    // terminal. Keep the lease/quarantine fail-closed until the matching frame
    // arrives or disposal closes the dedicated child.
    if (!turnId || !this.turnId || turnId !== this.turnId) return;
    if (this.handoffCollision) {
      this.handoffCollision = false;
      if (this.leaseKind === 'turn') this.release();
      else {
        this.quarantine?.release();
        this.quarantine = null;
      }
      return;
    }
    if (this.leaseKind !== 'turn') return;
    this.release();
  }

  /** Leave only the synthetic speech-process lease while an armed call is idle. */
  releaseStartupIfIdle(): void {
    if (this.leaseKind === 'startup') this.release();
  }

  releaseAll(): void {
    this.release();
  }

  private release(): void {
    this.lease?.release();
    this.lease = null;
    this.leaseKind = null;
    this.turnId = null;
    this.handoffCollision = false;
    this.quarantine?.release();
    this.quarantine = null;
  }

  private ensureQuarantine(reason: string): void {
    if (this.quarantine) return;
    this.quarantine = quarantineSessionTurn(
      'codex',
      this.sessionId,
      `${this.ownerPrefix}:collision:${reason}`,
    );
  }
}

/** Bounded, idempotent proof that an accepted interrupt becomes terminal. */
export class NativeTurnCollisionWatchdog {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly timeoutMs: number,
    private readonly maxTurns = 64,
  ) {}

  arm(turnId: string, onTimeout: (turnId: string) => void): boolean {
    // A collision without a provider turn id cannot be interrupted safely.
    // Trigger the fail-closed callback immediately instead of silently
    // returning an unarmed watchdog.
    if (!turnId) {
      onTimeout(turnId);
      return false;
    }
    if (this.timers.has(turnId)) return false;
    if (this.timers.size >= this.maxTurns) {
      onTimeout(turnId);
      return false;
    }
    const timer = setTimeout(() => {
      if (this.timers.get(turnId) !== timer) return;
      this.timers.delete(turnId);
      onTimeout(turnId);
    }, this.timeoutMs);
    timer.unref?.();
    this.timers.set(turnId, timer);
    return true;
  }

  complete(turnId: string): void {
    const timer = this.timers.get(turnId);
    if (!timer) return;
    clearTimeout(timer);
    this.timers.delete(turnId);
  }

  has(turnId: string): boolean {
    return this.timers.has(turnId);
  }

  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

/** A handoff with no matching provider turn is ambiguous: the turn may simply
 * be late. Its timeout must close the owning realtime child, never release the
 * lease and let a delayed turn run outside the gate. */
export class NativePendingHandoffWatchdog {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly timeoutMs: number) {}

  arm(onTimeout: () => void): void {
    this.clear();
    this.timer = setTimeout(() => {
      this.timer = null;
      onTimeout();
    }, this.timeoutMs);
    this.timer.unref?.();
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
