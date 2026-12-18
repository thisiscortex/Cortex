#!/usr/bin/env node
// Live check of the DeskDive host against the real binary (dev checkout or
// CORTEX_DESKDIVE_BIN). Needs Screen Recording for the *launching* app. Takes no
// pointer or keyboard action beyond a 50 ms wait. Not part of verify:deskdive.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createDeskDiveHost } = require('../electron/deskdive-host.js');
const { resolveDeskDive } = require('../electron/deskdive-resolve.js');

const resolved = resolveDeskDive({ isPackaged: false });
assert.ok(resolved.ok, `DeskDive not usable: ${resolved.problems.join(',')} (run: bun run prepare:deskdive -- --target current)`);
const host = createDeskDiveHost({ resolveBinary: () => resolved, pollMs: 200, idleMs: 3000 });
const me = { provider: 'claude', slug: 'live-check', sessionId: 'live-1' };
const events = [];
host.onState((e) => events.push(e.type === 'state' ? `state:${e.previous}->${e.state}` : e.type));
const time = async (label, fn) => { const t = performance.now(); const r = await fn(); console.log(`${label}: ${(performance.now() - t).toFixed(0)} ms`); return r; };
try {
  const status = await time('first call (spawn+init+status)', () => host.call(me, 'session_status', {}));
  console.log('state', status.structuredContent.state);
  const observed = await time('desktop_observe', () => host.call(me, 'desktop_observe', { max_size: [640, 360] }));
  const text = JSON.parse(observed.content.find((c) => c.type === 'text').text);
  assert.ok(observed.content.some((c) => c.type === 'image'), 'no image returned');
  const acted = await time('desktop_act wait', () => host.call(me, 'desktop_act', {
    envelope: { ...text.envelope, command_id: 'live-wait' }, action: { wait: { secs: 0, nanos: 50_000_000 } },
  }));
  assert.equal(JSON.parse(acted.content[0].text).status, 'executed');
  const stopped = await time('stop', () => host.stop(me));
  assert.equal(stopped.state, 'terminated');
  await assert.rejects(host.call(me, 'desktop_observe', {}), { code: 'session_not_active' });
  const resumed = await time('resume', () => host.resume(me));
  assert.equal(resumed.state, 'ready');
  await host.call(me, 'desktop_observe', { max_size: [320, 180] });
  assert.deepEqual(await time('release', () => host.release(me)), { released: true });
  await host.call(me, 'session_status', {});
  await new Promise((r) => setTimeout(r, 3600));
  assert.ok(events.includes('released'), `idle release missing: ${events.join(',')}`);
  console.log('events:', events.join(' '));
  console.log('verify-deskdive-live: ok');
} finally {
  host.dispose();
}
