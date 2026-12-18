// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { diveProbeIdentity, isDivePlanEligible, isDivePermissionTarget, resolveDiveBlock } from './dive-plan-gate';

describe('dive plan gate', () => {
  test('pro opens Dive', () => {
    expect(isDivePlanEligible('pro')).toBe(true);
  });
  test('the $100 Pro tier opens Dive', () => {
    for (const plan of ['prolite', 'promax', 'pro_5x', ' ProLite ']) expect(isDivePlanEligible(plan)).toBe(true);
  });
  test('other and unknown plans stay disabled', () => {
    expect(isDivePlanEligible('plus')).toBe(false);
    expect(isDivePlanEligible('free')).toBe(false);
    expect(isDivePlanEligible(null)).toBe(false);
    expect(isDivePlanEligible(undefined)).toBe(false);
    expect(isDivePlanEligible('')).toBe(false);
  });
  test('matching ignores case and padding', () => {
    expect(isDivePlanEligible(' Pro ')).toBe(true);
  });
});

describe('resolveDiveBlock', () => {
  const open = { planEligible: true, accessibility: 'granted', screenRecording: 'granted', driverInstalled: true } as const;
  test('open when plan, grants, and driver are good', () => {
    expect(resolveDiveBlock(open)).toBe(null);
  });
  test('plan gate first', () => {
    expect(resolveDiveBlock({ ...open, planEligible: false })).toBe('plan');
  });
  test('either missing grant blocks', () => {
    expect(resolveDiveBlock({ ...open, accessibility: 'denied' })).toBe('permissions');
    expect(resolveDiveBlock({ ...open, screenRecording: 'denied' })).toBe('permissions');
  });
  test('unprobed grants fail closed', () => {
    expect(resolveDiveBlock({ ...open, accessibility: 'unknown' })).toBe('permissions');
  });
  test('missing driver blocks after grants pass', () => {
    expect(resolveDiveBlock({ ...open, driverInstalled: false })).toBe('driver');
  });
  test('grants win over driver when both missing', () => {
    expect(resolveDiveBlock({ ...open, accessibility: 'denied', driverInstalled: false })).toBe('permissions');
  });
});

describe('diveProbeIdentity', () => {
  test('keeps real session ids', () => {
    expect(diveProbeIdentity('codex', 'abc', 'def')).toEqual({ provider: 'codex', slug: 'abc', sessionId: 'def' });
  });
  test('fills probe ids when no session is open', () => {
    expect(diveProbeIdentity('codex', '', '')).toEqual({ provider: 'codex', slug: 'dive', sessionId: 'preflight' });
  });
});

describe('isDivePermissionTarget', () => {
  test('accepts only the two macOS grants', () => {
    expect(isDivePermissionTarget('accessibility')).toBe(true);
    expect(isDivePermissionTarget('screen-recording')).toBe(true);
    expect(isDivePermissionTarget('microphone')).toBe(false);
    expect(isDivePermissionTarget('')).toBe(false);
    expect(isDivePermissionTarget(undefined)).toBe(false);
  });
});
