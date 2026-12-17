// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { diveVoiceComputerControl, shouldShowComputerVoiceNudge } from './computer-voice-nudge';

describe('computer voice nudge', () => {
  test('shows while voice is live and computer is off', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: true, computerControlOn: false, canEnable: true })).toBe(true);
  });
  test('hides when computer is already on', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: true, computerControlOn: true, canEnable: true })).toBe(false);
  });
  test('hides when voice is idle', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: false, computerControlOn: false, canEnable: true })).toBe(false);
  });
  test('hides when there is no way to enable', () => {
    expect(shouldShowComputerVoiceNudge({ voiceActive: true, computerControlOn: false, canEnable: false })).toBe(false);
  });
});

describe('dive voice computer control', () => {
  test('dive forces computer on even when the session setting is off', () => {
    expect(diveVoiceComputerControl(false, true)).toBe(true);
  });
  test('keeps the session setting when dive is not requested', () => {
    expect(diveVoiceComputerControl(true, false)).toBe(true);
    expect(diveVoiceComputerControl(false, false)).toBe(false);
  });
});
