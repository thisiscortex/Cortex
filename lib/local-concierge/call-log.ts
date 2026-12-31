import { appendFile } from 'node:fs';
import path from 'node:path';

const CODE = /^[A-Za-z0-9_.-]{1,80}$/;

/**
 * Adds why a call failed to the same file the Electron host writes. Only fixed
 * error codes are kept: no message, number, name or token.
 */
export function logCallFailure(event: string, cause: unknown): void {
  const directory = process.env.CORTEX_USER_DATA_DIR;
  if (!directory) return;
  const error = (cause && typeof cause === 'object' ? cause : {}) as Record<string, unknown>;
  const safe = (value: unknown) => (typeof value === 'string' && CODE.test(value) ? value : undefined);
  appendFile(
    path.join(directory, 'local-concierge-call-diagnostics.ndjson'),
    `${JSON.stringify({
      at: new Date().toISOString(), event, code: safe(error.code) || 'unknown', name: safe(error.name), phase: safe(error.phase),
    })}\n`,
    { mode: 0o600 },
    () => {},
  );
}
