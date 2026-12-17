// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { createScreenMemoryDaemon } from './screen-memory-daemon';

function fakeStore() {
  const frames: unknown[] = [];
  return {
    frames,
    store: { record: (frame: unknown) => { frames.push(frame); return frames.length; } },
  };
}

describe('screen-memory daemon', () => {
  test('records the first tick, then stays quiet on identical pixels', async () => {
    const { frames, store } = fakeStore();
    const pixels = Buffer.from('same-bytes');
    const daemon = createScreenMemoryDaemon({
      store,
      probe: () => ({ app: 'Safari', windowTitle: 'News', text: 'hello', pixels }),
    });
    const first = await daemon.tick(1000);
    expect(first.captured).toBe(true);
    expect(first.reason).toBe('initial');
    const second = await daemon.tick(2000);
    expect(second.captured).toBe(false);
    expect(frames.length).toBe(1);
  });

  test('focus change triggers a capture after the minimum gap', async () => {
    const { frames, store } = fakeStore();
    let title = 'Inbox';
    const daemon = createScreenMemoryDaemon({
      store,
      minGapMs: 1000,
      probe: () => ({ app: 'Mail', windowTitle: title, pixels: Buffer.from(`px-${title}`) }),
    });
    await daemon.tick(1000);
    title = 'Calendar';
    const changed = await daemon.tick(3000);
    expect(changed.captured).toBe(true);
    expect(changed.reason).toBe('focus-change');
    expect(frames.length).toBe(2);
  });

  test('a failing probe never throws, it just skips', async () => {
    const { frames, store } = fakeStore();
    const daemon = createScreenMemoryDaemon({
      store,
      probe: () => { throw new Error('no screen permission'); },
    });
    const tick = await daemon.tick(1000);
    expect(tick).toEqual({ captured: false, reason: 'probe-error' });
    expect(frames.length).toBe(0);
  });
});
