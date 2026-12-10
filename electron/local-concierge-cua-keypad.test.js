'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCuaKeypadOpener } = require('./local-concierge-cua-keypad');

const DEPS = Object.freeze({
  driverRoot: '/fake/driver-root',
  receiptKeyFile: '/fake/receipt.key',
  descriptorFile: '/fake/descriptor.json',
});

function fakeExecFile(responses) {
  const calls = [];
  return {
    calls,
    fn: (executable, args, options, callback) => {
      calls.push({ executable, args, options });
      const [, tool, argsJson] = args;
      const key = tool === 'call' ? args[1] : tool;
      const handler = responses[key];
      if (!handler) {
        callback(new Error(`unexpected tool ${key}`));
        return;
      }
      const result = handler(argsJson ? JSON.parse(argsJson) : null);
      if (result instanceof Error) {
        callback(result);
        return;
      }
      callback(null, JSON.stringify(result));
    },
  };
}

function fakeResolve(executable) {
  return () => ({ installed: !!executable, driverExecutable: executable, descriptorId: 'test' });
}

test('rejects invalid dependencies', () => {
  assert.throws(() => createCuaKeypadOpener({ ...DEPS, driverRoot: '' }), TypeError);
  assert.throws(() => createCuaKeypadOpener({ ...DEPS, callTimeoutMs: 0 }), TypeError);
  assert.throws(() => createCuaKeypadOpener({ ...DEPS, execFile: null }), TypeError);
});

test('resolves false immediately when the driver is not installed', async (t) => {
    const execFile = fakeExecFile({});
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve(null), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 123 }), false);
  assert.equal(execFile.calls.length, 0, 'never shells out when nothing is installed');
});

test('resolves false for an invalid pid without calling the driver', async (t) => {
    const execFile = fakeExecFile({});
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 0 }), false);
  assert.equal(await opener.tryOpenKeypad({ pid: -5 }), false);
  assert.equal(await opener.tryOpenKeypad({ pid: 1.5 }), false);
  assert.equal(execFile.calls.length, 0);
});

test('clicks the exact Keypad button and verifies the dial field appeared', async (t) => {
    let clicked = null;
  const execFile = fakeExecFile({
    list_windows: () => ({ windows: [{ pid: 999, window_id: 42, is_on_screen: true, app_name: 'Phone' }] }),
    get_window_state: (() => {
      let call = 0;
      return () => {
        call += 1;
        if (call === 1) {
          return {
            elements: [
              { role: 'AXTextField', label: 'Search' },
              { role: 'AXButton', label: 'Keypad', enabled: true, element_token: 'tok-1' },
            ],
          };
        }
        return { elements: [{ role: 'AXTextField', label: '' }] };
      };
    })(),
    click: (args) => { clicked = args; return {}; },
  });
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  const result = await opener.tryOpenKeypad({ pid: 999 });
  assert.equal(result, true);
  assert.deepEqual(clicked, { pid: 999, element_token: 'tok-1' });
});

test('reports already-open without clicking anything', async (t) => {
    const execFile = fakeExecFile({
    list_windows: () => ({ windows: [{ pid: 999, window_id: 42, is_on_screen: true, app_name: 'Phone' }] }),
    get_window_state: () => ({ elements: [{ role: 'AXTextField', label: '' }] }),
    click: () => { throw new Error('must not click when already open'); },
  });
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 999 }), true);
});

test('refuses to click when more than one Keypad-labelled button is present', async (t) => {
    const execFile = fakeExecFile({
    list_windows: () => ({ windows: [{ pid: 999, window_id: 42, is_on_screen: true, app_name: 'Phone' }] }),
    get_window_state: () => ({
      elements: [
        { role: 'AXButton', label: 'Keypad', enabled: true, element_token: 'tok-1' },
        { role: 'AXButton', label: 'Keypad', enabled: true, element_token: 'tok-2' },
      ],
    }),
    click: () => { throw new Error('must not click on an ambiguous match'); },
  });
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 999 }), false);
});

test('refuses when Phone has zero or more than one on-screen window', async (t) => {
    const noneOpen = fakeExecFile({ list_windows: () => ({ windows: [] }) });
  const opener1 = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: noneOpen.fn });
  assert.equal(await opener1.tryOpenKeypad({ pid: 999 }), false);

  const twoOpen = fakeExecFile({
    list_windows: () => ({
      windows: [
        { pid: 999, window_id: 1, is_on_screen: true },
        { pid: 999, window_id: 2, is_on_screen: true },
      ],
    }),
  });
  const opener2 = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: twoOpen.fn });
  assert.equal(await opener2.tryOpenKeypad({ pid: 999 }), false);
});

test('resolves false when the click does not produce a verified dial field', async (t) => {
    const execFile = fakeExecFile({
    list_windows: () => ({ windows: [{ pid: 999, window_id: 42, is_on_screen: true }] }),
    get_window_state: (() => {
      let call = 0;
      return () => {
        call += 1;
        if (call === 1) {
          return { elements: [{ role: 'AXButton', label: 'Keypad', enabled: true, element_token: 'tok-1' }] };
        }
        // The click was attempted but no dial field appeared afterward.
        return { elements: [] };
      };
    })(),
    click: () => ({}),
  });
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 999 }), false);
});

test('resolves false, never throws, when any driver call fails', async (t) => {
    const execFile = fakeExecFile({
    list_windows: () => new Error('boom'),
  });
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  await assert.doesNotReject(async () => {
    assert.equal(await opener.tryOpenKeypad({ pid: 999 }), false);
  });
});

test('resolves false, never throws, on a malformed (non-JSON) driver response', async (t) => {
    const execFile = {
    fn: (executable, args, options, callback) => callback(null, 'not json'),
  };
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 999 }), false);
});

test('never clicks a button whose label is not the exact string "Keypad"', async (t) => {
    const execFile = fakeExecFile({
    list_windows: () => ({ windows: [{ pid: 999, window_id: 42, is_on_screen: true }] }),
    get_window_state: () => ({
      elements: [
        { role: 'AXButton', label: 'keypad', enabled: true, element_token: 'tok-lower' },
        { role: 'AXButton', label: 'Keypad ', enabled: true, element_token: 'tok-trailing-space' },
        { role: 'AXButton', label: 'Keypad', enabled: false, element_token: 'tok-disabled' },
      ],
    }),
    click: () => { throw new Error('must not click any near-miss label'); },
  });
  const opener = createCuaKeypadOpener({ ...DEPS, resolveCuaDriverInstall: fakeResolve('/fake/cua-driver'), execFile: execFile.fn });
  assert.equal(await opener.tryOpenKeypad({ pid: 999 }), false);
});
