// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';

import { computerInstructionForTurn } from './realtime-executor-context';

describe('computerInstructionForTurn', () => {
  test('chat-hud plus opt-in carries the instruction block', () => {
    const block = computerInstructionForTurn({ surface: 'chat-hud', computerControl: true });
    expect(block.length).toBeGreaterThan(0);
    expect(block).toContain('mcp__computer_control__computer_use');
  });

  test('block covers Vietnamese computer commands', () => {
    const block = computerInstructionForTurn({ surface: 'chat-hud', computerControl: true });
    for (const verb of ['mở', 'chụp màn hình', 'nhấn', 'bấm', 'gõ', 'đóng', 'tìm']) {
      expect(block).toContain(verb);
    }
  });

  test('block covers acting, not just observing', () => {
    const block = computerInstructionForTurn({ surface: 'chat-hud', computerControl: true });
    for (const verb of ['open an app', 'click', 'type', 'scroll', 'press keys']) {
      expect(block).toContain(verb);
    }
  });

  test('any other surface or flag stays silent', () => {
    expect(computerInstructionForTurn({ surface: 'chat-hud', computerControl: false })).toBe('');
    expect(computerInstructionForTurn({ surface: 'chat-hud' })).toBe('');
    expect(computerInstructionForTurn({ surface: 'cortex', computerControl: true })).toBe('');
    expect(computerInstructionForTurn({})).toBe('');
  });
});
