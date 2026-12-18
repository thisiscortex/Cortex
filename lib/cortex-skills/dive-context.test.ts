// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';

import {
  getCortexSkill,
  renderCortexDiveContext,
  renderCortexTurnContext,
} from './registry';

describe('renderCortexDiveContext', () => {
  test('carries the computer-use guide in the exact index line format', () => {
    const skill = getCortexSkill('computer-use');
    expect(skill).not.toBeNull();
    const dive = renderCortexDiveContext('voice');
    expect(dive).toContain(`- computer-use — ${skill!.description}`);
  });

  test('drops the other guides and the headless-browser pointer', () => {
    const dive = renderCortexDiveContext('voice');
    for (const name of ['internal-browser', 'browser-diagnostics', 'memory', 'browser-wallet', 'sites-hosting']) {
      expect(dive).not.toContain(name);
    }
    expect(dive).not.toContain('Internal Browser');
    expect(dive).toContain('never a headless browser');
  });

  test('is a fraction of the full cortex context', () => {
    const dive = renderCortexDiveContext('voice');
    const full = renderCortexTurnContext('voice', 'cortex', 'default');
    expect(full.length).toBeGreaterThan(1000);
    expect(dive.length).toBeLessThan(full.length / 3);
  });
});
