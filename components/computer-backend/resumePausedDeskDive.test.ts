// @ts-expect-error Bun provides this module in the test runner.
import { afterEach, describe, expect, test } from 'bun:test';
import { resumePausedDeskDive } from './resumePausedDeskDive';

const identity = { provider: 'codex', sessionId: 'abc-123' };

function installBridge(state: unknown, resume: () => Promise<unknown> = async () => ({ running: true })) {
  const calls: string[] = [];
  (globalThis as any).window = {
    claudeSessions: {
      deskdive: {
        status: async () => { calls.push('status'); return state; },
        resume: async () => { calls.push('resume'); return resume(); },
      },
    },
  };
  return calls;
}

afterEach(() => { delete (globalThis as any).window; });

describe('resumePausedDeskDive', () => {
  test('resumes a session the mouse paused', async () => {
    const calls = installBridge({ running: true, state: 'paused' });
    expect(await resumePausedDeskDive(identity)).toBe(true);
    expect(calls).toEqual(['status', 'resume']);
  });

  test('leaves ready, running and user-stopped sessions alone', async () => {
    for (const state of ['ready', 'running', 'terminated']) {
      const calls = installBridge({ running: true, state });
      expect(await resumePausedDeskDive(identity)).toBe(false);
      expect(calls).toEqual(['status']);
    }
  });

  test('does nothing when this session owns no DeskDive child', async () => {
    const calls = installBridge({ running: false });
    expect(await resumePausedDeskDive(identity)).toBe(false);
    expect(calls).toEqual(['status']);
  });

  test('is a no-op without the bridge (browser or another window)', async () => {
    expect(await resumePausedDeskDive(identity)).toBe(false);
    (globalThis as any).window = {};
    expect(await resumePausedDeskDive(identity)).toBe(false);
  });

  test('a failing resume never blocks or throws', async () => {
    installBridge({ running: true, state: 'paused' }, async () => { throw new Error('boom'); });
    expect(await resumePausedDeskDive(identity)).toBe(false);
  });

  test('a hung bridge is abandoned within the budget', async () => {
    (globalThis as any).window = { claudeSessions: { deskdive: { status: () => new Promise(() => {}), resume: async () => ({}) } } };
    const started = Date.now();
    expect(await resumePausedDeskDive(identity)).toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
