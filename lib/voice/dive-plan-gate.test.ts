// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { isDivePlanEligible } from './dive-plan-gate';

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
