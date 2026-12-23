// @ts-expect-error Bun provides this test module at runtime.
import { describe, expect, test } from 'bun:test';
import { installDiveDriverAndWait } from './dive-driver-install';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('installDiveDriverAndWait', () => {
  test('waits for installation and returns ready on the same click', async () => {
    const responses = [
      jsonResponse({ operation: { terminal: false, phase: 'downloading' }, doctor: { installed: false, ok: false } }),
      jsonResponse({ operation: { terminal: true, phase: 'complete' }, doctor: { installed: true, ok: true } }),
    ];
    const fetchImpl = async (_input: string, init?: RequestInit) => init?.method === 'POST'
      ? jsonResponse({ operation: { terminal: false, phase: 'preflight' } })
      : responses.shift()!;

    expect(await installDiveDriverAndWait({ fetchImpl, sleep: async () => {}, timeoutMs: 10, pollIntervalMs: 5 })).toBe('ready');
  });

  test('joins an operation already in progress', async () => {
    const fetchImpl = async (_input: string, init?: RequestInit) => init?.method === 'POST'
      ? jsonResponse({ code: 'operation_in_progress' }, 409)
      : jsonResponse({ operation: { terminal: true, phase: 'complete' }, doctor: { installed: true, ok: true } });

    expect(await installDiveDriverAndWait({ fetchImpl, sleep: async () => {}, timeoutMs: 1, pollIntervalMs: 1 })).toBe('ready');
  });

  test('keeps Dive blocked after a terminal failure', async () => {
    const fetchImpl = async (_input: string, init?: RequestInit) => init?.method === 'POST'
      ? jsonResponse({ operation: { terminal: false, phase: 'preflight' } })
      : jsonResponse({ operation: { terminal: true, phase: 'failed' }, doctor: { installed: false, ok: false } });

    expect(await installDiveDriverAndWait({ fetchImpl, sleep: async () => {}, timeoutMs: 1, pollIntervalMs: 1 })).toBe('failed');
  });

  test('times out while a driver operation remains active', async () => {
    const fetchImpl = async (_input: string, init?: RequestInit) => init?.method === 'POST'
      ? jsonResponse({ operation: { terminal: false, phase: 'preflight' } })
      : jsonResponse({ operation: { terminal: false, phase: 'downloading' }, doctor: { installed: false, ok: false } });

    expect(await installDiveDriverAndWait({ fetchImpl, sleep: async () => {}, timeoutMs: 2, pollIntervalMs: 1 })).toBe('timeout');
  });
});
