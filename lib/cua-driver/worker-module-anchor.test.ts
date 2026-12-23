// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { cuaDriverWorkerModuleAnchor } from './worker-module-anchor';

describe('cuaDriverWorkerModuleAnchor', () => {
  test('resolves worker dependencies from the standalone cwd', () => {
    expect(cuaDriverWorkerModuleAnchor('C:\\Program Files\\W3I\\resources\\standalone'))
      .toBe('C:\\Program Files\\W3I\\resources\\standalone\\package.json');
  });

  test('does not derive the anchor from Electron argv', () => {
    expect(cuaDriverWorkerModuleAnchor('C:\\standalone')).not.toContain('app.asar');
  });
});
