'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { buildClaudeDesktopBridge } = require('./build-claude-desktop-bridge.cjs');
async function main() {
  const nativeSource = fs.readFileSync(path.join(__dirname, '../native/claude-desktop-bridge/bridge.mm'), 'utf8');
  assert.doesNotMatch(nativeSource, /activateWithOptions:|activateFromApplication:|openApplicationAtURL:|yieldActivationToApplication:|kAXRaiseAction/,
    'Desktop approval must never open, activate or raise a window, including as a fallback');
  assert.doesNotMatch(nativeSource, /CGEventPost\s*\(|CGEventPostToPid|CGEventCreateKeyboardEvent|usleep/,
    'native control is AXPress Stop only: no synthetic input and no focus-settling waits');
  assert.doesNotMatch(nativeSource, /allow_always|Always allow|Allow once/, 'permission replies belong to the PermissionRequest hook');
  const output = buildClaudeDesktopBridge();
  if (!output) { console.log('Claude Desktop native bridge: macOS qualification required.'); return; }
  const bridge = require(path.resolve(output));
  const invalid = JSON.parse(await bridge.run(JSON.stringify({ sessionId: '../escape' })));
  assert(['invalid_request', 'accessibility_required'].includes(invalid.status));
  const missing = JSON.parse(await bridge.run(JSON.stringify({ sessionId: 'local_00000000-0000-0000-0000-000000000000' })));
  assert(['session_not_visible', 'desktop_unavailable', 'accessibility_required'].includes(missing.status));
  if (process.argv.includes('--live-read')) {
    const id = process.argv.find(value => value.startsWith('local_'));
    assert(id, 'pass the Desktop session ID explicitly');
    const snapshot = JSON.parse(await bridge.run(JSON.stringify({ sessionId: id })));
    assert.equal(snapshot.status, 'available'); assert.equal(snapshot.sessionId, id);
    assert.match(snapshot.signature, /^[a-f0-9]{64}$/);
    const stale = JSON.parse(await bridge.run(JSON.stringify({ sessionId: id, action: 'stop', expectedSignature: '0'.repeat(64) })));
    assert.equal(stale.status, 'stale_request', 'a stale action must not press any UI control');
    console.log(JSON.stringify({ qualification: 'live read only', appVersion: snapshot.appVersion, phase: snapshot.phase,
      canStop: snapshot.canStop, permissionVisible: !!snapshot.permission }));
  }
  console.log('Claude Desktop native read qualification passed. No UI actions were performed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
