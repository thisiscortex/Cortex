import { createHash } from 'node:crypto';

export class SessionForkIdempotencyError extends Error {
  constructor(readonly code: 'idempotency_conflict', message: string) {
    super(message);
    this.name = 'SessionForkIdempotencyError';
  }
}

export function sessionForkRequestDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

/** In-memory guard used by a later durable operation store; no provider mutation occurs here. */
export class SessionForkIdempotencyRegistry<T> {
  private readonly entries = new Map<string, { digest: string; value: T }>();

  getOrCreate(clientRequestId: string, request: unknown, create: () => T): T {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(clientRequestId)) {
      throw new SessionForkIdempotencyError('idempotency_conflict', 'The fork client request ID is invalid.');
    }
    const digest = sessionForkRequestDigest(request);
    const existing = this.entries.get(clientRequestId);
    if (existing) {
      if (existing.digest !== digest) throw new SessionForkIdempotencyError('idempotency_conflict', 'The fork request ID was reused with different input.');
      return existing.value;
    }
    const value = create();
    this.entries.set(clientRequestId, { digest, value });
    return value;
  }
}
