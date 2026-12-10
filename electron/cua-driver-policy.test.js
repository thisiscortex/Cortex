'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const {
  CORTEX_DRIVER_TOOLS,
  CuaDriverPolicyError,
  renderSessionPolicy,
  resolveSessionPolicy,
} = require('./cua-driver-policy');

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cua-policy-test-'));
}

test('renders the shape a real cua-driver v0.19.3 accepts', () => {
  const yaml = renderSessionPolicy({ apps: [{ bundleId: 'com.apple.finder', pids: [720, 721] }] });
  // Field names and value forms below were each derived from the driver's own
  // parser errors; a regression here is a daemon that refuses to start.
  assert.match(yaml, /^version: 2$/m);
  assert.match(yaml, /^mode: bounded$/m);
  assert.match(yaml, /^expires_after: '8h'$/m); // a bare number is rejected: "expected s, m, or h"
  assert.match(yaml, /^ {4}- bundle_id: 'com\.apple\.finder'$/m);
  assert.match(yaml, /^ {6}windows: all$/m); // `true` is rejected: "expected all"
  assert.match(yaml, /^ {4}applications: \[720, 721\]$/m); // pids, not identities
  assert.match(yaml, /^ {4}display: true$/m); // false also refuses list_windows
  assert.match(yaml, /^allow:\n {2}tools:$/m); // not a bare `allow:` sequence
});

test('defaults to exactly the tools Cortex can reach', () => {
  const yaml = renderSessionPolicy({ apps: [{ bundleId: 'com.apple.finder' }] });
  for (const tool of CORTEX_DRIVER_TOOLS.filter((name) => name !== 'get_desktop_state')) {
    assert.match(yaml, new RegExp(`^ {4}- ${tool}$`, 'm'));
  }
  for (const tool of ['browser_navigate', 'clipboard_read', 'kill_app', 'set_config', 'page']) {
    assert.doesNotMatch(yaml, new RegExp(`- ${tool}$`, 'm'));
  }
});

test('full-display capture is opt-in, since it sees windows the app list excludes', () => {
  const apps = [{ bundleId: 'com.apple.finder' }];
  assert.doesNotMatch(renderSessionPolicy({ apps }), /- get_desktop_state$/m);
  assert.match(renderSessionPolicy({ apps, allowDesktopCapture: true }), /^ {4}- get_desktop_state$/m);
});

test('refuses a policy that would widen past the computer_use vocabulary', () => {
  assert.throws(
    () => renderSessionPolicy({ apps: [{ bundleId: 'com.apple.finder' }], tools: ['kill_app'] }),
    (error) => error instanceof CuaDriverPolicyError && error.code === 'policy_unknown_tool',
  );
});

test('requires exactly one application identity', () => {
  const cases = [{}, { bundleId: 'a.b', executable: '/bin/x' }, { executable: 'relative/x' }];
  for (const app of cases) {
    assert.throws(
      () => renderSessionPolicy({ apps: [app] }),
      (error) => error instanceof CuaDriverPolicyError && error.code === 'policy_app_identity',
      `expected ${JSON.stringify(app)} to be refused`,
    );
  }
});

test('an app named in the policy but not running grants no window scope', () => {
  const yaml = renderSessionPolicy({ apps: [{ bundleId: 'com.example.absent', pids: [] }] });
  assert.match(yaml, /^ {4}applications: \[\]$/m);
});

test('quoting cannot be broken out of', () => {
  const yaml = renderSessionPolicy({ apps: [{ executable: "/tmp/od'd\napp" }] });
  assert.match(yaml, /executable: '\/tmp\/od''d\napp'/);
});

test('no config file means standard mode, not a bounded policy', () => {
  const root = tempRoot();
  try {
    assert.equal(resolveSessionPolicy({ driverRoot: root, resolvePids: () => [] }), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a config file mints a policy against pids resolved at spawn time', () => {
  const root = tempRoot();
  try {
    fs.writeFileSync(path.join(root, 'session-policy.json'), JSON.stringify({ apps: [{ bundleId: 'com.apple.finder' }] }));
    let calls = 0;
    const resolvePids = () => [900 + (calls += 1)];

    const first = resolveSessionPolicy({ driverRoot: root, resolvePids });
    assert.equal(first.apps, 1);
    assert.match(fs.readFileSync(first.policyPath, 'utf8'), /applications: \[901\]/);

    // Re-resolved per launch: a policy pinned to a dead pid would scope the
    // driver to a process that no longer exists.
    const second = resolveSessionPolicy({ driverRoot: root, resolvePids });
    assert.match(fs.readFileSync(second.policyPath, 'utf8'), /applications: \[902\]/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a malformed config refuses the launch instead of falling back to standard', () => {
  const root = tempRoot();
  try {
    fs.writeFileSync(path.join(root, 'session-policy.json'), '{ not json');
    assert.throws(
      () => resolveSessionPolicy({ driverRoot: root, resolvePids: () => [] }),
      (error) => error instanceof CuaDriverPolicyError && error.code === 'policy_config_invalid',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
