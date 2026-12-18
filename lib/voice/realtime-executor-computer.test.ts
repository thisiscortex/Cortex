// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';

import { computerInstructionForTurn, resolveExecutorModelSource } from './realtime-executor-context';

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
    expect(computerInstructionForTurn({ dive: true })).toBe('');
    expect(computerInstructionForTurn({ surface: 'cortex', dive: true })).toBe('');
  });

  test('dive mode drives the computer on any surface', () => {
    for (const surface of ['cortex', 'chat-hud', undefined]) {
      const block = computerInstructionForTurn({ surface, computerControl: true, dive: true });
      expect(block.length).toBeGreaterThan(0);
      expect(block).toContain('Dive voice computer-use turn');
      expect(block).toContain('mcp__computer_control__computer_use');
      expect(block).toContain('instead of describing how to do it or scripting it with shell commands');
    }
  });

  test('dive mode bans the headless browser for visible tasks', () => {
    const block = computerInstructionForTurn({ surface: 'cortex', computerControl: true, dive: true });
    expect(block).toContain('mcp__cortex__browser_navigate');
    expect(block).toContain('drive it visibly');
  });

  test('dive mode prefers batch with one trailing capture', () => {
    const block = computerInstructionForTurn({ surface: 'cortex', computerControl: true, dive: true });
    expect(block).toContain('batch');
    expect(block).toContain('screenshotAfter');
    expect(block).toContain('Never capture again without an intervening action');
  });

  test('dive block keeps the vietnamese computer verbs', () => {
    const block = computerInstructionForTurn({ surface: 'cortex', computerControl: true, dive: true });
    for (const verb of ['mở', 'chụp màn hình', 'nhấn', 'bấm', 'gõ', 'đóng', 'tìm']) {
      expect(block).toContain(verb);
    }
  });
});

describe('resolveExecutorModelSource', () => {
  test('dive always takes the fast lane', () => {
    for (const policy of ['session', 'balanced', undefined] as const) {
      expect(resolveExecutorModelSource({ voiceExecutorModel: policy, browserIntent: true, multiSource: true, dive: true })).toBe('fast');
      expect(resolveExecutorModelSource({ voiceExecutorModel: policy, browserIntent: false, multiSource: false, dive: true })).toBe('fast');
    }
  });

  test('policy and deep research keep the session model', () => {
    expect(resolveExecutorModelSource({ voiceExecutorModel: 'session', browserIntent: false, multiSource: false })).toBe('session');
    expect(resolveExecutorModelSource({ voiceExecutorModel: 'balanced', browserIntent: false, multiSource: false })).toBe('session');
    expect(resolveExecutorModelSource({ voiceExecutorModel: undefined, browserIntent: true, multiSource: true })).toBe('session');
  });

  test('shallow turns fall to the fast model', () => {
    expect(resolveExecutorModelSource({ voiceExecutorModel: undefined, browserIntent: false, multiSource: false })).toBe('fast');
  });
});
