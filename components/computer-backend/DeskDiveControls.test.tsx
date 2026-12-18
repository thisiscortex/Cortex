// @ts-expect-error Bun provides this module in the test runner.
import { afterEach, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../messages/en.json';
import DeskDiveControls from './DeskDiveControls';
import type { UseDeskDive } from './useDeskDive';
import type { DeskDiveSetup } from './deskDiveModel';

const setup: DeskDiveSetup = {
  binary: { ok: true, version: '0.3.0', problems: [] },
  permissions: { accessibility: 'granted', screenRecording: 'denied' },
  doctor: { inputMonitoring: { ok: false } },
};
const hook = (over: Partial<UseDeskDive> = {}): UseDeskDive => ({
  available: true, setup, session: null, status: 'needs_permissions',
  refreshSetup: async () => {}, resume: async () => {}, stop: async () => {}, ...over,
});

function render(props: Partial<Parameters<typeof DeskDiveControls>[0]> = {}) {
  (globalThis as any).window = { claudeSessions: { deskdive: { status: () => {}, revealInputMonitoring: async () => true } } };
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <DeskDiveControls provider="claude" backend="deskdive" onBackendChange={() => {}} computerEnabled deskDive={hook()} onRevealSetup={() => {}} {...props} />
    </NextIntlClientProvider>,
  );
}

afterEach(() => { delete (globalThis as any).window; });

describe('DeskDiveControls', () => {
  test('shows the backend choice and all three grants with their state', () => {
    const html = render();
    expect(html).toContain('DeskDive');
    expect(html).toContain('Cortex driver');
    expect(html).toContain('aria-checked="true"');
    for (const name of ['Screen Recording', 'Accessibility', 'Input Monitoring']) expect(html).toContain(name);
    expect(html).toContain('Allowed');
    expect(html).toContain('Set up');
  });

  test('lists only the backends a provider and window can use', () => {
    const grok = render({ provider: 'grok', backend: 'cua' });
    expect(grok).toContain('Cortex driver');
    expect(grok).toContain('Nut.js (legacy)');
    expect(grok).not.toContain('DeskDive');
    expect(grok).not.toContain('OpenAI Computer Use');
    const codex = render({ provider: 'codex', backend: 'cua' });
    for (const name of ['Cortex driver', 'DeskDive', 'Nut.js (legacy)', 'OpenAI Computer Use']) expect(codex).toContain(name);
    expect(render({ provider: 'claude', backend: 'cua' })).not.toContain('OpenAI Computer Use');
    // Without the DeskDive bridge that option disappears but the others stay.
    const noBridge = render({ provider: 'codex', backend: 'cua', deskDive: hook({ available: false }) });
    expect(noBridge).not.toContain('DeskDive');
    expect(noBridge).toContain('OpenAI Computer Use');
  });

  test('paused and stopped offer Resume; a live ready session offers Stop', () => {
    const paused = render({ deskDive: hook({ status: 'paused' }) });
    expect(paused).toContain('you took the mouse');
    expect(paused).toContain('Resume');
    const stopped = render({ deskDive: hook({ status: 'stopped' }) });
    expect(stopped).toContain('Stopped');
    expect(stopped).toContain('Resume');
    const live = render({ deskDive: hook({ status: 'ready', session: { running: true, state: 'running' } }) });
    expect(live).toContain('Stop control');
    expect(live).not.toContain('Resume');
  });

  test('a held risky action offers Cancel and says Cortex cannot confirm it, never Resume', () => {
    const html = render({ deskDive: hook({ status: 'reviewing' }) });
    expect(html).toContain('cannot confirm');
    expect(html).toContain('Cancel the action');
    expect(html).not.toContain('Resume');
  });

  test('the cua backend shows only the choice, no DeskDive status or grants', () => {
    const html = render({ backend: 'cua' });
    expect(html).toContain('Cortex driver');
    expect(html).not.toContain('Input Monitoring');
    expect(html).not.toContain('Resume');
  });

  test('an unavailable build says so', () => {
    expect(render({ deskDive: hook({ status: 'unavailable' }) })).toContain('not available in this build');
  });
});
