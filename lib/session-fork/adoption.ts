import type { EngineKind } from '@/lib/engines/types';

export interface SessionForkTargetIdentity {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly slug: string;
  readonly cwd: string;
}

export class SessionForkAdoptionError extends Error {
  constructor(readonly code: 'invalid_target' | 'adoption_conflict', message: string) {
    super(message);
    this.name = 'SessionForkAdoptionError';
  }
}

function validIdentity(value: SessionForkTargetIdentity): boolean {
  return [value.provider, value.sessionId, value.slug, value.cwd].every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 512);
}

/** Adopt exactly one canonical target identity after a later first-send proof. */
export function adoptSessionForkTarget(
  current: SessionForkTargetIdentity | null,
  next: SessionForkTargetIdentity,
): SessionForkTargetIdentity {
  if (!validIdentity(next)) throw new SessionForkAdoptionError('invalid_target', 'The fork target identity is invalid.');
  if (!current) return Object.freeze({ ...next });
  if (current.provider === next.provider && current.sessionId === next.sessionId && current.slug === next.slug && current.cwd === next.cwd) return current;
  throw new SessionForkAdoptionError('adoption_conflict', 'The fork draft was already adopted by a different target.');
}
