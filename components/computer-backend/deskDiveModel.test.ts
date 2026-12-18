// @ts-expect-error Bun provides this module in the test runner.
import { describe, expect, test } from 'bun:test';
import { deskDiveStatus, grantsFrom, providerSupportsDeskDive, type DeskDiveSetup } from './deskDiveModel';

const setup = (over: Partial<DeskDiveSetup> = {}): DeskDiveSetup => ({
  binary: { ok: true, version: '0.3.0', problems: [] },
  permissions: { accessibility: 'granted', screenRecording: 'granted' },
  doctor: { inputMonitoring: { ok: true }, inputInjection: { ok: true } },
  ...over,
});

describe('deskDiveStatus', () => {
  test('ready when everything is granted, even with no session yet', () => {
    expect(deskDiveStatus(setup(), null)).toBe('ready');
    expect(deskDiveStatus(setup(), { running: false })).toBe('ready');
    expect(deskDiveStatus(null, null)).toBe('ready');
  });

  test('a pending Confirm is its own status and wins over setup problems', () => {
    const broken = setup({ binary: { ok: false, version: null, problems: ['x'] } });
    expect(deskDiveStatus(broken, { running: true, state: 'reviewing' })).toBe('reviewing');
    expect(deskDiveStatus(setup(), { running: false, state: 'reviewing' })).toBe('ready');
  });

  test('paused and stopped win over every setup problem', () => {
    const broken = setup({ binary: { ok: false, version: null, problems: ['binary_missing'] } });
    expect(deskDiveStatus(broken, { running: true, state: 'paused' })).toBe('paused');
    expect(deskDiveStatus(broken, { running: true, state: 'terminated' })).toBe('stopped');
    expect(deskDiveStatus(setup(), { running: true, state: 'running' })).toBe('ready');
  });

  test('a stale state of a session that is not running is ignored', () => {
    expect(deskDiveStatus(setup(), { running: false, state: 'paused' })).toBe('ready');
  });

  test('a missing binary is unavailable; only a known denial blocks on grants', () => {
    expect(deskDiveStatus(setup({ binary: { ok: false, version: null, problems: ['signature_invalid'] } }), null)).toBe('unavailable');
    expect(deskDiveStatus(setup({ permissions: { accessibility: 'denied', screenRecording: 'granted' } }), null)).toBe('needs_permissions');
    expect(deskDiveStatus(setup({ doctor: { inputMonitoring: { ok: false } } }), null)).toBe('needs_permissions');
    expect(deskDiveStatus(setup({ permissions: null, doctor: null }), null)).toBe('ready');
  });
});

describe('grants and providers', () => {
  test('three grants are derived independently and unknown stays unknown', () => {
    expect(grantsFrom(setup({ permissions: { screenRecording: 'denied' }, doctor: null }))).toEqual({
      screenRecording: 'denied', accessibility: 'unknown', inputMonitoring: 'unknown',
    });
    expect(grantsFrom(null)).toEqual({ screenRecording: 'unknown', accessibility: 'unknown', inputMonitoring: 'unknown' });
  });

  test('only image-reading providers can use DeskDive', () => {
    expect(providerSupportsDeskDive('claude')).toBe(true);
    expect(providerSupportsDeskDive('codex')).toBe(true);
    for (const p of ['grok', 'kimi', 'local', 'meta', 'antigravity', undefined]) expect(providerSupportsDeskDive(p)).toBe(false);
  });
});
