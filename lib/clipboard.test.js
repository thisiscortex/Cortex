import { afterEach, describe, expect, test } from 'bun:test';
import { writeClipboard } from './clipboard';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else delete globalThis.window;
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else delete globalThis.navigator;
});

describe('writeClipboard', () => {
  test('uses the native bridge when the browser clipboard is denied', async () => {
    const copied = [];
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { claudeSessions: { clipboard: { writeText: async (text) => { copied.push(text); } } } },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async () => { throw new Error('Write permission denied.'); } } },
    });

    await writeClipboard('/tmp/readme.md');

    expect(copied).toEqual(['/tmp/readme.md']);
  });

  test('surfaces the browser denial when no native bridge exists', async () => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async () => { throw new Error('Write permission denied.'); } } },
    });

    await expect(writeClipboard('copy')).rejects.toThrow('Write permission denied.');
  });
});
