import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const host = globalThis as typeof globalThis & { __cortexGoogleMcpGrantKey?: Buffer };
const key = host.__cortexGoogleMcpGrantKey ??= randomBytes(32);

export function googleMcpGrant(turn: string): string {
  return createHmac('sha256', key).update(turn).digest('hex');
}

export function acceptsGoogleMcpGrant(turn: string, provided: string): boolean {
  return /^[\w.:-]{1,512}$/.test(turn) && /^[a-f0-9]{64}$/.test(provided)
    && timingSafeEqual(Buffer.from(googleMcpGrant(turn), 'hex'), Buffer.from(provided, 'hex'));
}
