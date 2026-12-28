'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');

const {
  LocalConciergePhoneAutomationError,
  createMacosPhoneAutomationRunner,
} = require('./local-concierge-phone-automation');

const PHONE = '+84901234567';

function fakeChild({ output = null, exitCode = 0, autoExit = true } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kills = [];
  child.source = null;
  child.kill = (signal) => {
    child.kills.push(signal);
    return true;
  };
  child.stdin = {
    end(source) {
      child.source = String(source);
      if (!autoExit) return;
      queueMicrotask(() => {
        if (output !== null) child.stdout.emit('data', Buffer.from(output));
        child.emit('exit', exitCode);
      });
    },
  };
  return child;
}

function fakeSystemAudioRoute() {
  let active = null;
  let nextId = 1;
  const calls = [];
  return {
    calls,
    async probe() {
      calls.push(['probe']);
      return { inputAvailable: true, outputAvailable: true };
    },
    async prepare() {
      calls.push(['prepare']);
      active = { id: nextId++ };
      return active;
    },
    async restore(lease) {
      calls.push(['restore', lease.id]);
      if (active === lease) active = null;
    },
    async restoreActive() {
      calls.push(['restoreActive']);
      active = null;
    },
  };
}

function runnerHarness(children, sourceEnv = {}, systemAudioRoute = fakeSystemAudioRoute(), runnerOptions = {}) {
  const spawnCalls = [];
  const queue = [...children];
  const logLines = [];
  const runner = createMacosPhoneAutomationRunner({
    ...runnerOptions,
    sourceEnv,
    systemAudioRoute,
    logPath: '/fixture/userData/local-concierge-call-diagnostics.ndjson',
    fs: {
      appendFileSync(path, contents) {
        assert.equal(path, '/fixture/userData/local-concierge-call-diagnostics.ndjson');
        logLines.push(JSON.parse(String(contents).trim()));
      },
    },
    spawn(executable, args, options) {
      const child = queue.shift();
      assert.ok(child, 'the fixture must provide one child per spawn');
      spawnCalls.push({ executable, args, options, child });
      return child;
    },
    // Every JXA command now tries a real-launch-free Phone ensure step first
    // (see runJxa's ensurePhoneRunningPid). Default to a fake that reports
    // Phone already running and never shells out to the real OS, so tests
    // that do not care about this step do not depend on -- or wait on --
    // pgrep/open actually existing; explicit runnerOptions.execFile still
    // wins when a test needs to exercise this directly.
    execFile: runnerOptions.execFile || ((file, args, options, callback) => {
      if (file === '/usr/bin/pgrep') { callback(null, '4242\n'); return; }
      callback(null, '');
    }),
  });
  return { runner, spawnCalls, logLines };
}

function expectAutomationCode(code) {
  return (error) => error instanceof LocalConciergePhoneAutomationError && error.code === code;
}

async function captureJxaSource(command, runnerOptions = {}) {
  const result = command === 'probe'
    ? JSON.stringify({
      ok: true,
      keypad: true,
      inputAvailable: true,
      outputAvailable: true,
      currentCall: 'idle',
    })
    : JSON.stringify({
      ok: true,
      state: command === 'prepare'
        ? 'ready'
        : command === 'dial' ? 'dialing'
          : command === 'answer' ? 'connected'
            : command === 'watch_inbound' ? 'idle'
              : 'ended',
    });
  const child = fakeChild({ output: result });
  const needsActiveRoute = command === 'monitor' || command === 'monitor_end';
  const dialChild = needsActiveRoute
    ? fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })
    : null;
  const { runner } = runnerHarness(
    dialChild ? [dialChild, child] : [child],
    {},
    fakeSystemAudioRoute(),
    runnerOptions,
  );
  if (command === 'dial') await runner.dial(PHONE);
  else if (command === 'monitor') { await runner.dial(PHONE); await runner.monitor(); }
  else if (command === 'monitor_end') { await runner.dial(PHONE); await runner.monitorEnd(); }
  else if (command === 'reconcile_idle') await runner.reconcileIdle();
  else if (command === 'probe') await runner.probe();
  else if (command === 'prepare') await runner.prepareForExternalDial();
  else if (command === 'watch_inbound') await runner.watchInbound();
  else if (command === 'answer') await runner.answer();
  else await runner.hangup();
  assert.ok(child.source);
  return child.source;
}

function uiElement({
  role = 'AXGroup',
  subrole = '',
  name = '',
  description = '',
  value = '',
  identifier = '',
  axIdentifier = identifier,
  visible = true,
  enabled = true,
  children = () => [],
  click = () => true,
  axMenuItemMarkChar = undefined,
  axSelected = undefined,
  axPress = null,
  position = null,
  size = null,
} = {}) {
  const resolved = (entry) => (typeof entry === 'function' ? entry() : entry);
  const entireContents = () => {
    // System Events' `entireContents()` returns descendants, not the owning
    // window. Mirror its depth-first order so reviewed NotificationCenter
    // content-index selectors are exercised against the real JXA shape.
    const contents = [];
    const stack = [...resolved(children)].reverse();
    while (stack.length) {
      const element = stack.pop();
      contents.push(element);
      const nested = element.uiElements();
      for (let index = nested.length - 1; index >= 0; index -= 1) stack.push(nested[index]);
    }
    return contents;
  };
  return {
    role: () => resolved(role),
    subrole: () => resolved(subrole),
    name: () => resolved(name),
    description: () => resolved(description),
    value: () => resolved(value),
    identifier: () => resolved(identifier),
    attributes: () => {
      const attributes = [{
        name: () => 'AXIdentifier',
        value: () => resolved(axIdentifier),
      }];
      if (resolved(axMenuItemMarkChar) !== undefined) attributes.push({
        name: () => 'AXMenuItemMarkChar',
        value: () => resolved(axMenuItemMarkChar),
      });
      if (resolved(axSelected) !== undefined) attributes.push({
        name: () => 'AXSelected',
        value: () => resolved(axSelected),
      });
      return attributes;
    },
    visible: () => resolved(visible),
    enabled: () => resolved(enabled),
    position: () => resolved(position),
    size: () => resolved(size),
    uiElements: children,
    entireContents,
    click,
    actions: () => (typeof axPress === 'function' ? [{
      name: () => 'AXPress',
      perform: axPress,
    }] : []),
  };
}

function treeElement() {
  const children = [];
  const element = uiElement({ children: () => children });
  element.fixtureChildren = children;
  return element;
}

function installElementAt(root, path, leaf) {
  let current = root;
  for (let offset = 0; offset < path.length; offset += 1) {
    const index = path[offset];
    while (current.fixtureChildren.length <= index) current.fixtureChildren.push(treeElement());
    if (offset === path.length - 1) current.fixtureChildren[index] = leaf;
    else current = current.fixtureChildren[index];
  }
}

function callRow(identifier) {
  const call = uiElement({
    role: 'AXButton',
    description: 'Call',
    identifier: `call-${identifier}`,
    visible: true,
  });
  return uiElement({
    identifier,
    children: () => [uiElement({ name: 'Contact resolved result' }), call],
  });
}

function runDialJxa(source, {
  keypadPresent = true,
  keypadAlreadyOpen = false,
  keypadSurfacePresent = true,
  // The physical Phone 26 toolbar accepts the AXPress and opens nothing; only a
  // real mouse press on the same reviewed element opens the Keypad popover.
  // Both builds are exercised, because the program keeps trying AXPress first.
  keypadOpensOnPress = true,
  keypadOpensOnClick = true,
  // Phone can create the Keypad popover a moment after the press or click.
  keypadSurfaceReadyAfterMs = 0,
  keypadInitialValue = '',
  keypadEchoedValue = PHONE,
  missingDigit = null,
  inputSystemSetting = 'mark',
  outputSystemSetting = 'mark',
  endCallState = 'none',
  callAxPress = () => true,
  callTransition = true,
  // Simulates the user not having Phone.app open yet: System Events reports
  // no such process until the program itself activates the app, mirroring
  // the real macOS behavior of a process only registering after launch.
  phoneRunningInitially = true,
} = {}) {
  let clockMs = 0;
  let fieldText = keypadInitialValue;
  let keypadOpen = keypadAlreadyOpen;
  let keypadPresses = 0;
  let keypadOpenedAtMs = null;
  const surfaceReady = () => keypadOpen
    && keypadSurfacePresent
    && (keypadSurfaceReadyAfterMs <= 0
      || (keypadOpenedAtMs !== null && clockMs - keypadOpenedAtMs >= keypadSurfaceReadyAfterMs));
  let digitPresses = 0;
  let enteredDigits = '';
  let callClicks = 0;
  let callPresses = 0;
  let keypadClicks = 0;
  const window = treeElement();
  // Geometry mirrors the physical Phone window and its toolbar Keypad segment,
  // so the reviewed-center aim and the inside-the-window bounds check are both
  // exercised against real numbers.
  const KEYPAD_FRAME = { x: 760, y: 255, width: 37, height: 36 };
  window.position = () => [120, 180];
  window.size = () => [740, 470];
  const openKeypad = () => {
    keypadOpen = true;
    if (keypadOpenedAtMs === null) keypadOpenedAtMs = clockMs;
  };
  if (keypadPresent) {
    installElementAt(window, [1, 2, 0, 0], uiElement({
      role: 'AXButton',
      description: 'Keypad',
      position: [KEYPAD_FRAME.x, KEYPAD_FRAME.y],
      size: [KEYPAD_FRAME.width, KEYPAD_FRAME.height],
      axPress: () => {
        keypadPresses += 1;
        if (keypadOpensOnPress) openKeypad();
        return true;
      },
    }));
  }
  const fieldBase = uiElement({
    role: () => surfaceReady() ? 'AXTextField' : 'AXGroup',
    visible: () => surfaceReady(),
    enabled: () => surfaceReady(),
    value: () => fieldText,
  });
  const field = new Proxy(fieldBase, {
    set(target, property, next) {
      if (property === 'value') {
        fieldText = String(next);
        enteredDigits = fieldText === '+' ? '' : enteredDigits;
        return true;
      }
      target[property] = next;
      return true;
    },
  });
  const call = uiElement({
    role: () => surfaceReady() ? 'AXButton' : 'AXGroup',
    description: 'Call',
    visible: () => surfaceReady(),
    enabled: () => surfaceReady(),
    click: () => { callClicks += 1; return true; },
    axPress: typeof callAxPress === 'function'
      ? () => {
        callPresses += 1;
        return callAxPress();
      }
      : null,
  });
  // Physical Phone 26 paths inspected on this Mac: Keypad is an AXPopover child
  // of the primary window holding the direct text field, the digit grid and the
  // Call control.
  installElementAt(window, [5, 0, 0, 0, 0, 0, 0, 0, 0], field);
  const keypadDigitIndex = { '1': 0, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '0': 11 };
  for (const [digit, index] of Object.entries(keypadDigitIndex)) {
    if (digit === missingDigit) continue;
    installElementAt(window, [5, 0, 0, 0, 0, 0, 0, 1, index], uiElement({
      role: () => surfaceReady() ? 'AXButton' : 'AXGroup',
      description: digit,
      visible: () => surfaceReady(),
      enabled: () => surfaceReady(),
      axPress: () => {
        digitPresses += 1;
        enteredDigits += digit;
        fieldText = `+${enteredDigits}` === PHONE ? keypadEchoedValue : `+${enteredDigits}`;
        return true;
      },
    }));
  }
  installElementAt(window, [5, 0, 0, 0, 0, 0, 0, 2], call);
  const recentsSurface = uiElement({
    role: 'AXScrollArea',
    identifier: '',
    axIdentifier: 'RecentsTabCollectionView',
    children: () => [],
  });
  installElementAt(window, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], recentsSurface);
  if (endCallState !== 'none') {
    const endCallControlElement = uiElement({
      role: 'AXButton',
      name: 'End Call',
      visible: endCallState !== 'hidden',
      enabled: endCallState !== 'disabled',
    });
    installElementAt(window, [2], endCallControlElement);
    // Mirrors the real System Events `buttons()` specifier, which searches the
    // whole window subtree for AXButton elements in one Apple event — the
    // same role-scoped fast path callSurfacePresent's no-snapshot branch uses.
    window.buttons = () => [endCallControlElement];
  } else {
    const activeCallControl = uiElement({
      role: 'AXButton',
      name: 'End Call',
      visible: true,
      enabled: true,
    });
    installElementAt(window, [2], uiElement({
      children: () => (callTransition && callPresses > 0 ? [activeCallControl] : []),
    }));
    window.buttons = () => (callTransition && callPresses > 0 ? [activeCallControl] : []);
  }

  const menuItems = [
    uiElement({ name: 'Microphone' }),
    uiElement({
      name: 'Use System Setting',
      axMenuItemMarkChar: inputSystemSetting === 'mark' ? '✓' : '',
      axSelected: inputSystemSetting === 'selected',
    }),
    uiElement({ name: 'BlackHole 2ch' }),
    uiElement({ name: 'Output' }),
    uiElement({
      name: 'Use System Setting',
      axMenuItemMarkChar: outputSystemSetting === 'mark' ? '✓' : '',
      axSelected: outputSystemSetting === 'selected',
    }),
    uiElement({ name: 'BlackHole 16ch' }),
  ];
  const menu = { menuItems: () => menuItems };
  const video = uiElement({ name: 'Video' });
  video.menus = () => [menu];
  const menuBar = { menuBarItems: () => [treeElement(), treeElement(), treeElement(), video] };
  // Real JXA window specifiers are both indexable (`.windows[0]`, used by
  // phoneWindow()) and callable (`.windows()`, used by the role-scoped
  // directEndCallControlIn fast path), so this fake models both.
  const phoneProcess = { windows: callableList([window]), menuBars: [menuBar] };
  let phoneAppActivateCalls = 0;
  let phoneProcessRegistered = phoneRunningInitially;
  const phoneApplication = {
    includeStandardAdditions: false,
    activate: () => {
      phoneAppActivateCalls += 1;
      // A real cold `activate()` launches Phone and its process registers
      // with System Events shortly after; the fake models it as immediate
      // so the wait loop's very next poll observes it.
      phoneProcessRegistered = true;
    },
  };
  const systemEvents = {
    processes: {
      byName: (name) => {
        if (name === 'Phone' && !phoneProcessRegistered) {
          throw new Error('System Events got an error: Application isn\'t running.');
        }
        return phoneProcess;
      },
    },
    keyCode: () => undefined,
  };
  const logs = [];
  // Stand in for the CoreGraphics mouse press. Only a left-button release whose
  // point lands inside the reviewed Keypad segment counts as a click on it, so a
  // mis-aimed event fails the same way a real one would.
  const clickedPoints = [];
  const coreGraphics = {
    import: () => undefined,
    CGPointMake: (x, y) => ({ x, y }),
    kCGEventLeftMouseDown: 'leftMouseDown',
    kCGEventLeftMouseUp: 'leftMouseUp',
    kCGMouseButtonLeft: 0,
    kCGHIDEventTap: 'hidEventTap',
    CGEventCreateMouseEvent: (_source, type, point) => ({ type, point }),
    CGEventPost: (_tap, event) => {
      if (!event || event.type !== 'leftMouseUp') return undefined;
      clickedPoints.push(event.point);
      const inside = event.point.x >= KEYPAD_FRAME.x
        && event.point.x <= KEYPAD_FRAME.x + KEYPAD_FRAME.width
        && event.point.y >= KEYPAD_FRAME.y
        && event.point.y <= KEYPAD_FRAME.y + KEYPAD_FRAME.height;
      if (!inside || !keypadPresent) return undefined;
      keypadClicks += 1;
      if (keypadOpensOnClick) openKeypad();
      return undefined;
    },
  };
  const dollar = Object.assign(() => null, coreGraphics);
  const serialized = vm.runInNewContext(source, {
    // The generated program calls Application('System Events') for the AX
    // tree and Application('com.apple.mobilephone') to launch/foreground
    // Phone itself; real JXA resolves those to two distinct applications.
    Application: (idOrName) => (idOrName === 'com.apple.mobilephone' ? phoneApplication : systemEvents),
    Date: { now: () => clockMs },
    delay: (seconds) => { clockMs += seconds * 1000; },
    console: { log: (line) => { logs.push(String(line)); } },
    ObjC: { import: () => undefined },
    $: dollar,
  }, { timeout: 1_000 });
  return {
    result: JSON.parse(serialized),
    logs,
    clockMs,
    keypadPresses,
    keypadClicks,
    clickedPoints,
    digitPresses,
    callClicks,
    callPresses,
    fieldText,
    phoneAppActivateCalls,
  };
}

function runHangupJxa(source, createChildren, { recentsElements = [] } = {}) {
  let clockMs = 0;
  let clicks = 0;
  let clicked = false;
  const endCall = uiElement({
    role: 'AXButton',
    name: 'End Call',
    click: () => {
      clicks += 1;
      clicked = true;
      return true;
    },
  });
  const timer = uiElement({ role: 'AXStaticText', name: '00:12' });
  const recentTimestamp = uiElement({
    role: 'AXStaticText',
    name: '12:15',
    identifier: '',
    axIdentifier: 'Timestamp',
  });
  const liveSurface = uiElement({
    children: () => createChildren({ clockMs, clicked, endCall, timer, recentTimestamp }),
  });
  const recentsSurface = uiElement({
    identifier: '',
    axIdentifier: 'RecentsTabCollectionView',
    children: () => [recentTimestamp, ...recentsElements],
  });
  const root = treeElement();
  installElementAt(root, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], recentsSurface);
  installElementAt(root, [2], liveSurface);
  const phoneProcess = {
    windows: [root],
    menuBars: [],
  };
  const systemEvents = {
    processes: { byName: () => phoneProcess },
    keyCode: () => undefined,
  };
  const serialized = vm.runInNewContext(source, {
    Application: () => systemEvents,
    Date: { now: () => clockMs },
    delay: (seconds) => { clockMs += seconds * 1000; },
    console: { log: () => undefined },
    ObjC: { import: () => undefined },
    $: () => null,
  }, { timeout: 1_000 });
  return { result: JSON.parse(serialized), clockMs, clicks };
}

test('runner keeps the target off argv/env and accepts only command-specific bounded results', async () => {
  const children = [
    fakeChild({ output: JSON.stringify({
      ok: false,
      keypad: true,
      inputAvailable: false,
      outputAvailable: true,
      currentCall: 'idle',
    }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
    fakeChild({ output: JSON.stringify({ ok: false, code: 'phone_target_not_found' }) }),
  ];
  const { runner, spawnCalls } = runnerHarness(children, {
    HOME: '/Users/fixture',
    USER: 'fixture',
    LANG: 'en_US.UTF-8',
    OPENAI_API_KEY: 'must-not-cross',
    ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN: 'must-not-cross',
  });

  assert.deepEqual(await runner.probe(), {
    ok: false,
    keypad: true,
    inputAvailable: false,
    outputAvailable: true,
    currentCall: 'idle',
  });
  assert.deepEqual(await runner.dial(PHONE), { ok: true, state: 'dialing' });
  assert.deepEqual(await runner.hangup(), { ok: true, state: 'ended' });
  assert.deepEqual(await runner.dial(PHONE), { ok: false, code: 'phone_target_not_found' });
  assert.equal(spawnCalls.length, 4);
  for (const call of spawnCalls) {
    assert.equal(call.executable, '/usr/bin/osascript');
    assert.deepEqual(call.args, ['-l', 'JavaScript']);
    assert.deepEqual(call.options.env, {
      HOME: '/Users/fixture',
      USER: 'fixture',
      LANG: 'en_US.UTF-8',
    });
    assert.equal(JSON.stringify({ args: call.args, env: call.options.env }).includes(PHONE), false);
    if (call.child.source.includes('"command":"dial"')) {
      assert.equal(call.child.source.includes(JSON.stringify(PHONE)), true, 'the target crosses only anonymous stdin');
    } else {
      assert.equal(call.child.source.includes(PHONE), false, 'non-dial commands must not receive the target');
    }
  }
});

test('a fresh idle probe is consumed once by the following Keypad dial without repeating the slow Phone-tree proof', async () => {
  const probe = fakeChild({ output: JSON.stringify({
    ok: true,
    keypad: true,
    inputAvailable: true,
    outputAvailable: true,
    currentCall: 'idle',
  }) });
  const dial = fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) });
  const { runner } = runnerHarness([probe, dial]);

  await runner.probe();
  await runner.dial(PHONE);

  assert.match(dial.source, /const FRESH_IDLE_PROOF = true;/,
    'only a successful, just-completed idle probe may enable the shallow recheck');
  assert.match(dial.source, /surfacePresentAfterFreshIdleProof\(\)/,
    'the shortcut must still check the live banner and direct semantic controls');
  assert.match(dial.source, /: callSurfacePresent\(process\)/,
    'a missing or expired receipt must retain the original full fail-closed proof');
  assert.doesNotThrow(() => new vm.Script(dial.source),
    'the receipt-specific JXA program must compile before it can control Phone');
});

test('runner retains the system-default lease through dialing and restores it on natural end', async () => {
  const route = fakeSystemAudioRoute();
  const { runner } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ], {}, route);

  assert.deepEqual(await runner.dial(PHONE), { ok: true, state: 'dialing' });
  assert.deepEqual(route.calls, [['prepare']]);
  assert.deepEqual(await runner.monitorEnd(), { ok: true, state: 'ended' });
  assert.deepEqual(route.calls, [['prepare'], ['restore', 1]]);
});

test('explicit inbound release restores the active route without starting a Phone automation child', async () => {
  const route = fakeSystemAudioRoute();
  const { runner, spawnCalls } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
  ], {}, route);

  await runner.dial(PHONE);
  assert.deepEqual(await runner.release(), { ok: true, state: 'ended' });
  assert.equal(spawnCalls.length, 1, 'release must not inspect or control Phone');
  assert.deepEqual(route.calls, [['prepare'], ['restore', 1]]);
});

function fakePgrepExecFile({ pid = 4321 } = {}) {
  const calls = [];
  return {
    calls,
    fn: (file, args, options, callback) => {
      calls.push({ file, args });
      if (file === '/usr/bin/pgrep') {
        if (pid) { callback(null, `${pid}\n`); return; }
        callback(new Error('no matching process'));
        return;
      }
      if (file === '/usr/bin/open') { callback(null, ''); return; }
      callback(new Error(`unexpected execFile target ${file}`));
    },
  };
}

test('a CuaDriver keypad opener is tried alongside the audio-route lease and never gates dial success', async () => {
  const execFile = fakePgrepExecFile({ pid: 4321 });
  const tryOpenKeypadCalls = [];
  const cuaKeypadOpener = {
    tryOpenKeypad: async (args) => { tryOpenKeypadCalls.push(args); return true; },
  };
  const { runner } = runnerHarness(
    [fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })],
    {},
    fakeSystemAudioRoute(),
    { execFile: execFile.fn, cuaKeypadOpener },
  );
  assert.deepEqual(await runner.dial(PHONE), { ok: true, state: 'dialing' });
  assert.deepEqual(tryOpenKeypadCalls, [{ pid: 4321 }]);
  assert.ok(execFile.calls.some((call) => call.file === '/usr/bin/pgrep'));
});

test('a failing or unavailable CuaDriver keypad opener never breaks dial', async () => {
  const execFile = fakePgrepExecFile({ pid: 4321 });
  const throwingOpener = { tryOpenKeypad: async () => { throw new Error('cua exploded'); } };
  const { runner: runner1 } = runnerHarness(
    [fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })],
    {},
    fakeSystemAudioRoute(),
    { execFile: execFile.fn, cuaKeypadOpener: throwingOpener },
  );
  assert.deepEqual(await runner1.dial(PHONE), { ok: true, state: 'dialing' });

  // Phone not found by pgrep and never launched successfully: the opener
  // must simply never be called, not throw or hang dial().
  const noPidExecFile = fakePgrepExecFile({ pid: null });
  const shouldNeverRun = { tryOpenKeypad: async () => { throw new Error('must not be called without a pid'); } };
  const { runner: runner2 } = runnerHarness(
    [fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })],
    {},
    fakeSystemAudioRoute(),
    { execFile: noPidExecFile.fn, cuaKeypadOpener: shouldNeverRun },
  );
  assert.deepEqual(await runner2.dial(PHONE), { ok: true, state: 'dialing' });
});

test('every Phone-affecting JXA command tries the permission-free Phone launch first, with or without a CuaDriver keypad opener', async () => {
  // Application(...).activate() inside the JXA program itself needs
  // per-app-pair Automation permission, separate from Accessibility, and
  // was observed silently doing nothing when that grant is missing -- no
  // error, no window. `open -b` has no such gate, so runJxa() now tries it
  // before every Phone-affecting command, not only when a CuaDriver keypad
  // opener is configured. The inbound watch is intentionally passive.
  const execFile = fakePgrepExecFile({ pid: 4321 });
  const { runner } = runnerHarness(
    [fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })],
    {},
    fakeSystemAudioRoute(),
    { execFile: execFile.fn },
  );
  assert.deepEqual(await runner.dial(PHONE), { ok: true, state: 'dialing' });
  assert.ok(execFile.calls.some((call) => call.file === '/usr/bin/pgrep'),
    'the Phone-ensure step must run before every Phone-affecting JXA command, not only when a CuaDriver opener is configured');
});

test('inbound watch observes NotificationCenter without opening Phone', async () => {
  const execFile = fakePgrepExecFile({ pid: null });
  const { runner } = runnerHarness(
    [fakeChild({ output: JSON.stringify({ ok: true, state: 'idle' }) })],
    {},
    fakeSystemAudioRoute(),
    { execFile: execFile.fn },
  );
  assert.deepEqual(await runner.watchInbound(), { ok: true, state: 'idle' });
  assert.equal(execFile.calls.length, 0, 'an idle inbound watch must not probe or launch Phone');
});

test('ensureAppOpen launches Phone through the same permission-free path, standalone and before any JXA command', async () => {
  // Callers use this to start Phone launching the moment a call attempt
  // begins, independent of whether a JXA command (probe/dial/...) ever runs
  // at all -- e.g. when an earlier gate like Wi-Fi or media preflight blocks
  // the call first. It must resolve true/false rather than throw, and must
  // never spawn the osascript child itself.
  const notRunning = fakePgrepExecFile({ pid: null });
  const { runner: cold, spawnCalls: coldSpawns } = runnerHarness([], {}, fakeSystemAudioRoute(), {
    execFile: notRunning.fn,
  });
  assert.equal(await cold.ensureAppOpen(), false, 'no pid ever appears in this fixture, so launch is reported as failed');
  assert.ok(notRunning.calls.some((call) => call.file === '/usr/bin/open'),
    'ensureAppOpen must attempt the same permission-free `open -b` launch as every JXA command');
  assert.equal(coldSpawns.length, 0, 'ensureAppOpen must never spawn the osascript child');

  const running = fakePgrepExecFile({ pid: 4321 });
  const { runner: warm, spawnCalls: warmSpawns } = runnerHarness([], {}, fakeSystemAudioRoute(), {
    execFile: running.fn,
  });
  assert.equal(await warm.ensureAppOpen(), true);
  assert.equal(warmSpawns.length, 0);

  const throwing = { fn: () => { throw new Error('execFile is unavailable'); } };
  const { runner: broken } = runnerHarness([], {}, fakeSystemAudioRoute(), { execFile: throwing.fn });
  await assert.doesNotReject(broken.ensureAppOpen(), 'ensureAppOpen must never throw, only resolve false');
});

test('ensureAppOpen settles briefly after a fresh launch, but resolves immediately when Phone was already running', async () => {
  // A registered pid only proves Phone's process exists, not that its window
  // has appeared yet, so a fresh launch must pause before the caller's next
  // check reaches Phone. An already-running Phone has no such race and must
  // not pay that latency on every ordinary readiness check.
  let launched = false;
  const execFile = (file, args, options, callback) => {
    if (file === '/usr/bin/pgrep') {
      if (launched) { callback(null, '9911\n'); return; }
      callback(new Error('no matching process'));
      return;
    }
    if (file === '/usr/bin/open') { launched = true; callback(null, ''); return; }
    callback(new Error(`unexpected execFile target ${file}`));
  };
  const { runner: cold } = runnerHarness([], {}, fakeSystemAudioRoute(), { execFile });
  const coldStarted = Date.now();
  assert.equal(await cold.ensureAppOpen(), true);
  assert.ok(Date.now() - coldStarted >= 700,
    `a freshly launched Phone must settle before resolving (took ${Date.now() - coldStarted}ms)`);

  const { runner: warm } = runnerHarness([], {}, fakeSystemAudioRoute(), {
    execFile: fakePgrepExecFile({ pid: 4321 }).fn,
  });
  const warmStarted = Date.now();
  assert.equal(await warm.ensureAppOpen(), true);
  assert.ok(Date.now() - warmStarted < 700, 'an already-running Phone must resolve without the settle delay');
});

test('an invalid CuaDriver keypad opener is rejected at construction', () => {
  assert.throws(() => createMacosPhoneAutomationRunner({
    systemAudioRoute: fakeSystemAudioRoute(),
    cuaKeypadOpener: { tryOpenKeypad: 'not a function' },
  }), TypeError);
  assert.throws(() => createMacosPhoneAutomationRunner({
    systemAudioRoute: fakeSystemAudioRoute(),
    cuaKeypadOpener: {},
  }), TypeError);
});

test('external tel preparation holds the verified route without passing a target to JXA', async () => {
  const route = fakeSystemAudioRoute();
  const { runner, spawnCalls } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ready' }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ], {}, route);

  assert.deepEqual(await runner.prepareForExternalDial(), { ok: true, state: 'ready' });
  assert.deepEqual(route.calls, [['prepare']]);
  assert.equal(spawnCalls[0].child.source.includes(PHONE), false);
  assert.match(spawnCalls[0].child.source, /"command":"prepare"/);
  assert.deepEqual(await runner.hangup(), { ok: true, state: 'ended' });
  assert.deepEqual(route.calls, [['prepare'], ['restore', 1]]);
});

test('runner restores the system-default lease after verified hangup and pre-call failure', async () => {
  const hungUpRoute = fakeSystemAudioRoute();
  const hungUp = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ], {}, hungUpRoute).runner;
  await hungUp.dial(PHONE);
  assert.deepEqual(await hungUp.hangup(), { ok: true, state: 'ended' });
  assert.deepEqual(hungUpRoute.calls, [['prepare'], ['restore', 1]]);

  const failedRoute = fakeSystemAudioRoute();
  const failed = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: false, code: 'phone_target_not_found' }) }),
  ], {}, failedRoute).runner;
  assert.deepEqual(await failed.dial(PHONE), { ok: false, code: 'phone_target_not_found' });
  assert.deepEqual(failedRoute.calls, [['prepare'], ['restore', 1]]);
});

test('idle reconciliation restores an owned lease or any retained active route without pressing hangup', async () => {
  const ownedRoute = fakeSystemAudioRoute();
  const owned = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ], {}, ownedRoute).runner;
  await owned.dial(PHONE);
  assert.deepEqual(await owned.reconcileIdle(), { ok: true, state: 'ended' });
  assert.deepEqual(ownedRoute.calls, [['prepare'], ['restore', 1]]);

  const retainedRoute = fakeSystemAudioRoute();
  const retained = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ], {}, retainedRoute).runner;
  assert.deepEqual(await retained.reconcileIdle(), { ok: true, state: 'ended' });
  assert.deepEqual(retainedRoute.calls, [['restoreActive']]);
});

test('runner cancellation restores the system-default lease after killing JXA', async () => {
  const route = fakeSystemAudioRoute();
  const child = fakeChild({ autoExit: false });
  const { runner } = runnerHarness([child], {}, route);
  const controller = new AbortController();
  const pending = runner.dial(PHONE, { signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, expectAutomationCode('phone_automation_cancelled'));
  assert.deepEqual(child.kills, ['SIGKILL']);
  assert.deepEqual(route.calls, [['prepare'], ['restore', 1]]);
});

test('runner rejects unsafe, extra, or command-incompatible child results without reflecting them', async () => {
  const unsafe = `unsafe ${PHONE}\nsecret`;
  const children = [
    fakeChild({ output: JSON.stringify({ ok: false, code: unsafe }) }),
    fakeChild({ output: JSON.stringify({ ok: false, code: 123 }) }),
    fakeChild({ output: JSON.stringify({ ok: false, code: 'phone_target_not_found', diagnostic: PHONE }) }),
    fakeChild({ output: JSON.stringify({ ok: true, state: 'connected' }) }),
  ];
  for (let index = 0; index < children.length; index += 1) {
    const { runner } = runnerHarness([children[index]]);
    await assert.rejects(
      runner.dial(PHONE),
      (error) => expectAutomationCode('phone_automation_invalid_result')(error)
        && !error.message.includes(PHONE)
        && !error.message.includes(unsafe),
    );
  }
});

test('ambiguous JXA failure keeps the audio lease until verified cleanup', async () => {
  const route = fakeSystemAudioRoute();
  const invalid = fakeChild({ output: JSON.stringify({ ok: true, state: 'connected' }) });
  const ended = fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) });
  const { runner } = runnerHarness([invalid, ended], {}, route);

  await assert.rejects(runner.dial(PHONE), expectAutomationCode('phone_automation_invalid_result'));
  assert.deepEqual(route.calls, [['prepare']], 'ambiguous dial failure must retain routing');
  assert.deepEqual(await runner.hangup(), { ok: true, state: 'ended' });
  assert.deepEqual(route.calls, [['prepare'], ['restore', 1]]);
});

test('an unverified post-AXPress transition retains the audio lease for semantic cleanup', async () => {
  const route = fakeSystemAudioRoute();
  const { runner } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: false, code: 'phone_call_transition_unverified' }) }),
  ], {}, route);

  assert.deepEqual(await runner.dial(PHONE), { ok: false, code: 'phone_call_transition_unverified' });
  assert.deepEqual(route.calls, [['prepare']],
    'a possibly-live call must not restore the physical route until semantic cleanup succeeds');
});

test('AbortSignal cancels pre-spawn and running osascript children deterministically', async () => {
  const child = fakeChild({ autoExit: false });
  const { runner, spawnCalls } = runnerHarness([child]);

  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  await assert.rejects(runner.dial(PHONE, { signal: alreadyAborted.signal }), expectAutomationCode('phone_automation_cancelled'));
  assert.equal(spawnCalls.length, 0, 'a pre-aborted request must not spawn osascript');

  const active = new AbortController();
  const running = runner.dial(PHONE, { signal: active.signal });
  // dial() now also awaits the permission-free Phone-ensure step (a bounded
  // execFile round trip) before runJxa() spawns osascript, one more async
  // hop than a fixed microtask-tick count reliably covers.
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(spawnCalls.length, 1);
  active.abort();
  await assert.rejects(running, expectAutomationCode('phone_automation_cancelled'));
  assert.deepEqual(child.kills, ['SIGKILL']);

  // A late child exit after cancellation must not replace the cancellation
  // result or settle the promise a second time.
  child.emit('exit', 9);
  await new Promise((resolve) => setImmediate(resolve));
});

test('runner waits for an aborted monitor child to exit before spawning semantic hangup', async () => {
  const monitorChild = fakeChild({ autoExit: false });
  const { runner, spawnCalls } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    monitorChild,
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ]);
  await runner.dial(PHONE);

  const controller = new AbortController();
  const monitoring = runner.monitor({ signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(spawnCalls.length, 2, 'monitor must own the second JXA child');

  controller.abort();
  await assert.rejects(monitoring, expectAutomationCode('phone_automation_cancelled'));
  assert.deepEqual(monitorChild.kills, ['SIGKILL']);

  const pendingHangup = runner.hangup();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(spawnCalls.length, 2,
    'semantic End Call must not overlap the killed monitor before its process exits');

  monitorChild.emit('exit', 9);
  assert.deepEqual(await pendingHangup, { ok: true, state: 'ended' });
  assert.equal(spawnCalls.length, 3);
});

test('runner releases JXA admission when a child emits error', async () => {
  const failedChild = fakeChild({ autoExit: false });
  const { runner, spawnCalls } = runnerHarness([
    failedChild,
    fakeChild({ output: JSON.stringify({
      ok: true,
      keypad: true,
      inputAvailable: true,
      outputAvailable: true,
      currentCall: 'idle',
    }) }),
  ]);

  const failedProbe = runner.probe();
  await new Promise((resolve) => setImmediate(resolve));
  failedChild.emit('error', new Error('spawn failed'));
  await assert.rejects(failedProbe, expectAutomationCode('phone_automation_unavailable'));

  assert.deepEqual(await runner.probe(), {
    ok: true,
    keypad: true,
    inputAvailable: true,
    outputAvailable: true,
    currentCall: 'idle',
  });
  assert.equal(spawnCalls.length, 2, 'a child error must release admission for a later command');
});

test('runner fails closed when an aborted monitor child misses the short drain window', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const monitorChild = fakeChild({ autoExit: false });
  const { runner, spawnCalls } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    monitorChild,
    fakeChild({ output: JSON.stringify({ ok: true, state: 'ended' }) }),
  ]);
  await runner.dial(PHONE);

  const controller = new AbortController();
  const monitoring = runner.monitor({ signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(monitoring, expectAutomationCode('phone_automation_cancelled'));

  const pendingHangup = runner.hangup();
  assert.equal(spawnCalls.length, 2);
  // hangup()'s own runJxa() call now also awaits the permission-free
  // Phone-ensure step before it can even reach the drain-timeout timer
  // this advances below -- see the identical note in the next test.
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1_000);
  await assert.rejects(pendingHangup, expectAutomationCode('phone_automation_cancel_drain_timeout'));
  assert.equal(spawnCalls.length, 2,
    'a drain timeout must report failure instead of spawning a concurrent JXA process');

  monitorChild.emit('exit', 9);
  assert.deepEqual(await runner.hangup(), { ok: true, state: 'ended' });
  assert.equal(spawnCalls.length, 3, 'a later retry may proceed only after the old child exits');
});

test('timeout codes include only a fixed recognized stage and never arbitrary stderr text', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = fakeChild({ autoExit: false });
  const { runner } = runnerHarness([child]);
  const pending = runner.dial(PHONE);
  // dial() now also awaits the permission-free Phone-ensure step before
  // runJxa() spawns the child and registers its own dial timeout. Flush
  // enough real microtask/macrotask turns to guarantee that timeout has
  // actually been registered before mock.timers.tick() below advances the
  // mocked clock -- ticking past a timeout that does not exist yet would
  // never fire it once it is finally registered, hanging the test forever.
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  child.stderr.emit('data', Buffer.from([
    'CORTEX_PHONE_STAGE:dial_target',
    `CORTEX_PHONE_STAGE:private_${PHONE}`,
    `raw diagnostic ${PHONE}`,
  ].join('\n')));
  const rejected = assert.rejects(
    pending,
    (error) => expectAutomationCode('phone_automation_timeout_dial_target')(error)
      && !error.code.includes(PHONE)
      && !error.message.includes(PHONE),
  );
  t.mock.timers.tick(50_000);
  await rejected;
  assert.deepEqual(child.kills, ['SIGKILL']);
});

test('generated launchPhone waits for the window and retries the reopen nudge once before giving up', async () => {
  const source = await captureJxaSource('dial');
  // A cold-launched process can register before its window exists, and a
  // running-but-window-less Phone (a person closed the window without
  // quitting) does not always reopen one just from setting frontmost.
  const functionBody = source.slice(
    source.indexOf('function launchPhone()'),
    source.indexOf('function probe()'),
  );
  assert.ok(functionBody.includes('waitForPhoneWindow(process, PHONE_WINDOW_READY_WINDOW_MS)'),
    'launchPhone must wait for the window, not just the process');
  const activateCalls = [...functionBody.matchAll(/activatePhoneApplication\(\)/g)].length;
  assert.equal(activateCalls, 2,
    'the cold-launch path and the reopen-retry path must both be present exactly once');
  assert.ok(functionBody.includes("stage('launch_reopen')"),
    'the reopen retry must be diagnosable as its own stage');
  // The retry must be conditional on the window still being missing, not
  // unconditional -- an already-visible window must never be re-activated.
  const reopenIndex = functionBody.indexOf("stage('launch_reopen')");
  const guardIndex = functionBody.lastIndexOf('if (!waitForPhoneWindow', reopenIndex);
  assert.ok(guardIndex >= 0 && guardIndex < reopenIndex,
    'the reopen nudge must be guarded by the first wait having failed');
});

test('dial launches Phone.app itself when the user has not opened it yet, then dials normally', async () => {
  const source = await captureJxaSource('dial');

  // Phone not running: System Events reports no such process until the
  // program activates it, mirroring a person who never opened Phone.app.
  const coldLaunch = runDialJxa(source, { phoneRunningInitially: false });
  assert.deepEqual(coldLaunch.result, { ok: true, state: 'dialing' },
    'a cold-launched Phone must still complete the same dial as an already-open one');
  assert.equal(coldLaunch.phoneAppActivateCalls, 1,
    'the automation must open Phone.app itself instead of failing or waiting on the user');
  assert.equal(coldLaunch.fieldText, PHONE);
  assert.equal(coldLaunch.callPresses, 1);

  // Phone already running: no extra activate() beyond the frontmost nudge
  // launchPhone always performs, so an already-open Phone is never
  // needlessly relaunched.
  const alreadyRunning = runDialJxa(source, { phoneRunningInitially: true });
  assert.deepEqual(alreadyRunning.result, { ok: true, state: 'dialing' });
  assert.equal(alreadyRunning.phoneAppActivateCalls, 0,
    'an already-open Phone must not be re-activated on the normal path');
});

test('probe launches Phone.app itself when the user has not opened it yet, then reports readiness normally', async () => {
  const source = await captureJxaSource('probe');

  const coldLaunch = runDialJxa(source, {
    phoneRunningInitially: false,
    keypadPresent: false,
    keypadAlreadyOpen: true,
  });
  assert.deepEqual(coldLaunch.result, {
    ok: true,
    keypad: true,
    inputAvailable: true,
    outputAvailable: true,
    currentCall: 'idle',
  });
  assert.equal(coldLaunch.phoneAppActivateCalls, 1,
    'probe must open Phone.app itself rather than reporting not-ready when it is simply not open yet');
});

test('generated direct-keypad dial program verifies Phone system-setting routes, enters digits through Keypad AXPress, and verifies a semantic dial transition', async () => {
  const source = await captureJxaSource('dial');
  const audioStage = source.indexOf("stage('dial_audio')");
  const routeVerification = source.indexOf('verifySystemAudioRoute(process);');
  const keypadOpen = source.indexOf('const keypad = openDirectKeypad(process);');
  const keypadEntry = source.indexOf('const entered = enterExactE164ThroughKeypad(keypad);');
  const callPress = source.indexOf('if (!call || !pressExactAXPress(call))');
  const transitionCheck = source.indexOf('if (!waitForDialTransition(process))');
  assert.ok(audioStage >= 0 && routeVerification > audioStage && keypadOpen > routeVerification && keypadEntry > keypadOpen && callPress > keypadEntry
    && transitionCheck > callPress);
  assert.equal(source.includes('keypad.field.value = REQUEST.phone;'), false,
    'full-number AXValue assignment must not bypass the reviewed Keypad buttons');
  assert.equal(source.includes('directSearchField'), false, 'direct-number dialing must not use Phone search');
  assert.equal(source.includes('NO_MATCH_QUERY'), false, 'direct-number dialing must not use a Recents negative search');
  assert.equal(source.includes('pressMenuItem'), false, 'Phone device rows must not be clicked');
});

test('generated inbound watcher requires an exact Accept/Decline pair and answer re-proves before one exact AXPress', async () => {
  const watchSource = await captureJxaSource('watch_inbound');
  const answerSource = await captureJxaSource('answer');
  assert.match(watchSource, /INCOMING_ACCEPT_CONTROL_LABEL/);
  assert.match(watchSource, /INCOMING_DECLINE_CONTROL_LABEL/);
  assert.ok(watchSource.indexOf('fastLiveCallBanner()') < watchSource.indexOf('incomingCallBanner()'),
    'an existing live call must outrank a ringing candidate');
  assert.match(watchSource, /incomingControlMatches\(element, INCOMING_ACCEPT_CONTROL_LABEL\)/);
  assert.match(watchSource, /incomingControlMatches\(element, INCOMING_DECLINE_CONTROL_LABEL\)/);
  assert.match(watchSource, /return accept && decline \? \{ accept, decline \} : null;/);
  assert.doesNotMatch(watchSource, /accept && decline && callKind/);
  assert.ok(answerSource.indexOf('const banner = incomingCallBanner();') < answerSource.indexOf('clickReviewedControlCenter(banner.window, banner.accept)'),
    'the exact incoming banner must be re-proved immediately before the physical click');
  assert.match(answerSource, /!clicked && !pressExactAXPress\(banner.accept\)/,
    'AXPress must stay a fallback for the same exact Accept control');
  assert.doesNotMatch(answerSource, /phone_answer_unverified/);
});

test('probe reports only a visible enabled semantic End Call control as busy before dialing', async () => {
  const source = await captureJxaSource('probe');
  const base = {
    baselineRows: [],
    filteredRows: [],
  };

  assert.equal(runDialJxa(source, { ...base, endCallState: 'visible' }).result.currentCall, 'busy');
  assert.equal(runDialJxa(source, { ...base, endCallState: 'hidden' }).result.currentCall, 'idle');
  assert.equal(runDialJxa(source, { ...base, endCallState: 'disabled' }).result.currentCall, 'idle');
  assert.equal(runDialJxa(source, base).result.currentCall, 'idle');
});

test('probe accepts an already-open empty reviewed Keypad surface without pressing its toolbar control', async () => {
  const source = await captureJxaSource('probe');
  const open = runDialJxa(source, { keypadPresent: false, keypadAlreadyOpen: true });
  assert.deepEqual(open.result, {
    ok: true,
    keypad: true,
    inputAvailable: true,
    outputAvailable: true,
    currentCall: 'idle',
  });
  assert.equal(open.keypadPresses, 0);

  const occupied = runDialJxa(source, {
    keypadPresent: false,
    keypadAlreadyOpen: true,
    keypadInitialValue: '+',
  });
  assert.equal(occupied.result.keypad, false);
  assert.equal(occupied.result.ok, false);
  assert.equal(occupied.keypadPresses, 0);
});

test('target-free preparation reuses an empty reviewed Keypad surface and rejects an occupied one', async () => {
  const source = await captureJxaSource('prepare');
  const open = runDialJxa(source, { keypadPresent: false, keypadAlreadyOpen: true });
  assert.deepEqual(open.result, { ok: true, state: 'ready' });
  assert.equal(open.keypadPresses, 0);
  assert.equal(open.callPresses, 0);

  const occupied = runDialJxa(source, {
    keypadPresent: false,
    keypadAlreadyOpen: true,
    keypadInitialValue: '+',
  });
  assert.deepEqual(occupied.result, { ok: false, code: 'phone_keypad_not_empty' });
  assert.equal(occupied.keypadPresses, 0);
  assert.equal(occupied.callPresses, 0);
});

test('both section-specific Use System Setting checkmarks are required before Call', async () => {
  const source = await captureJxaSource('dial');
  const routed = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
  });

  assert.deepEqual(routed.result, { ok: true, state: 'dialing' });
  assert.equal(routed.callClicks, 0);
  assert.equal(routed.callPresses, 1);

  const unverifiedInput = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    inputSystemSetting: 'none',
  });
  assert.deepEqual(unverifiedInput.result, { ok: false, code: 'audio_input_route_unverified' });
  assert.equal(unverifiedInput.fieldText, '');
  assert.equal(unverifiedInput.callClicks, 0);
  assert.equal(unverifiedInput.callPresses, 0);

  const unverifiedOutput = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    outputSystemSetting: 'none',
  });
  assert.deepEqual(unverifiedOutput.result, { ok: false, code: 'audio_output_route_unverified' });
  assert.equal(unverifiedOutput.fieldText, '');
  assert.equal(unverifiedOutput.callClicks, 0);
  assert.equal(unverifiedOutput.callPresses, 0);
});

test('generated dial program uses AXPress when a no-op direct click is available', async () => {
  const source = await captureJxaSource('dial');
  const routed = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    // The old direct click path returned true without changing Phone. The
    // result may be dialing only after the semantic AXPress action runs.
    callAxPress: () => true,
  });

  assert.deepEqual(routed.result, { ok: true, state: 'dialing' });
  assert.equal(routed.callClicks, 0, 'a no-throw click must not be treated as dial evidence');
  assert.equal(routed.callPresses, 1, 'the exact semantic Phone action must run');
});

test('dial fails closed when AXPress does not produce Phone\'s semantic call transition', async () => {
  const source = await captureJxaSource('dial');
  const unverified = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    callTransition: false,
  });

  assert.deepEqual(unverified.result, { ok: false, code: 'phone_call_transition_unverified' });
  assert.equal(unverified.callClicks, 0);
  assert.equal(unverified.callPresses, 1);
  assert.ok(unverified.clockMs >= 29_800,
    `the JXA child must wait for the bounded semantic transition after AXPress (observed ${unverified.clockMs}ms)`);
});

test('the explicit press-only development path returns promptly after the exact Call AXPress', async () => {
  const source = await captureJxaSource('dial', { acceptPressOnlyDial: true });
  const accepted = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    callTransition: false,
  });

  assert.deepEqual(accepted.result, { ok: true, state: 'dialing' });
  assert.equal(accepted.callClicks, 0);
  assert.equal(accepted.callPresses, 1);
  assert.ok(accepted.clockMs < 4_000,
    `press-only acceptance must not spend the old multi-second settle window (observed ${accepted.clockMs}ms)`);
});

test('generated dial program fails closed when Call lacks exactly one AXPress action', async () => {
  const source = await captureJxaSource('dial');
  const routed = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    callAxPress: null,
  });

  assert.deepEqual(routed.result, { ok: false, code: 'phone_keypad_call_control_missing' });
  assert.equal(routed.callClicks, 0);
  assert.equal(routed.callPresses, 0);
});

test('explicit AXSelected true is accepted as a strict alternative to a checkmark', async () => {
  const source = await captureJxaSource('dial');
  const routed = runDialJxa(source, {
    baselineRows: [],
    filteredRows: ['recentCall-a'],
    inputSystemSetting: 'selected',
    outputSystemSetting: 'selected',
  });

  assert.deepEqual(routed.result, { ok: true, state: 'dialing' });
  assert.equal(routed.callClicks, 0);
  assert.equal(routed.callPresses, 1);
});

test('direct Keypad dialing accepts only an empty reviewed field and an E.164-preserving echo', async () => {
  const source = await captureJxaSource('dial');

  const direct = runDialJxa(source);
  assert.deepEqual(direct.result, { ok: true, state: 'dialing' });
  assert.equal(direct.keypadClicks, 1, 'the mouse press opens the Keypad before any AXPress fallback');
  assert.equal(direct.keypadPresses, 0);
  assert.equal(direct.fieldText, PHONE);
  assert.equal(direct.callClicks, 0);
  assert.equal(direct.digitPresses, PHONE.length - 1);
  assert.equal(direct.callPresses, 1);

  const alreadyOpen = runDialJxa(source, { keypadPresent: false, keypadAlreadyOpen: true });
  assert.deepEqual(alreadyOpen.result, { ok: true, state: 'dialing' });
  assert.equal(alreadyOpen.keypadPresses, 0);
  assert.equal(alreadyOpen.fieldText, PHONE);
  assert.equal(alreadyOpen.callClicks, 0);
  assert.equal(alreadyOpen.digitPresses, PHONE.length - 1);
  assert.equal(alreadyOpen.callPresses, 1);

  const formattedEcho = runDialJxa(source, { keypadEchoedValue: '+84 (901) 234-567' });
  assert.deepEqual(formattedEcho.result, { ok: true, state: 'dialing' });
  assert.equal(formattedEcho.fieldText, '+84 (901) 234-567');
  assert.equal(formattedEcho.callClicks, 0);
  assert.equal(formattedEcho.digitPresses, PHONE.length - 1);
  assert.equal(formattedEcho.callPresses, 1);

  const alreadyEntering = runDialJxa(source, { keypadInitialValue: '+' });
  assert.deepEqual(alreadyEntering.result, { ok: false, code: 'phone_keypad_not_empty' });
  assert.equal(alreadyEntering.fieldText, '+', 'a pre-existing Keypad value is never cleared by automation');
  assert.equal(alreadyEntering.keypadClicks, 1);
  assert.equal(alreadyEntering.keypadPresses, 0);
  assert.equal(alreadyEntering.callClicks, 0);
  assert.equal(alreadyEntering.callPresses, 0);

  const mismatchedEcho = runDialJxa(source, { keypadEchoedValue: '+84999999999' });
  assert.deepEqual(mismatchedEcho.result, { ok: false, code: 'phone_keypad_value_mismatch' });
  assert.equal(mismatchedEcho.callClicks, 0);
  assert.equal(mismatchedEcho.digitPresses, PHONE.length - 1);
  assert.equal(mismatchedEcho.callPresses, 0);

  const droppedPlus = runDialJxa(source, { keypadEchoedValue: '84901234567' });
  assert.deepEqual(droppedPlus.result, { ok: false, code: 'phone_keypad_value_mismatch' });
  assert.equal(droppedPlus.callClicks, 0);
  assert.equal(droppedPlus.callPresses, 0);

  const missingDigit = runDialJxa(source, { missingDigit: '5' });
  assert.deepEqual(missingDigit.result, { ok: false, code: 'phone_keypad_digit_control_missing' });
  assert.equal(missingDigit.callClicks, 0);
  assert.equal(missingDigit.callPresses, 0);

  const missingKeypad = runDialJxa(source, { keypadPresent: false });
  assert.deepEqual(missingKeypad.result, { ok: false, code: 'phone_keypad_surface_unavailable' });
  assert.equal(missingKeypad.callClicks, 0);
  assert.equal(missingKeypad.callPresses, 0);

  const missingKeypadSurface = runDialJxa(source, { keypadSurfacePresent: false });
  assert.deepEqual(missingKeypadSurface.result, { ok: false, code: 'phone_keypad_surface_unavailable' });
  assert.equal(missingKeypadSurface.callClicks, 0);
  assert.equal(missingKeypadSurface.callPresses, 0);
  // A refusal must stay diagnosable: no target has been entered yet, so the
  // bounded, digit-free window dump is emitted before giving up.
  assert.ok(missingKeypadSurface.logs.some((line) => line.startsWith('CORTEX_PHONE_WINDOWS:')),
    'the refusal must emit the bounded window-shape diagnostic');
  // The path-annotated candidate dump is what makes a changed Phone tree
  // diagnosable, and it must never carry a digit from the target.
  const keypadShape = missingKeypadSurface.logs.find((line) => line.startsWith('CORTEX_PHONE_KEYPAD:'));
  assert.ok(keypadShape, 'the refusal must emit the keypad-candidate diagnostic');
  const parsedShape = JSON.parse(keypadShape.slice('CORTEX_PHONE_KEYPAD:'.length));
  assert.equal(parsedShape.tag, 'dial_keypad_unavailable');
  assert.ok(Array.isArray(parsedShape.candidates));
  assert.equal(/[0-9]/.test(JSON.stringify(parsedShape.candidates.map((c) => c.t))), false,
    'candidate labels must be digit-free');
});

test('dial waits for a Keypad surface Phone creates asynchronously', async () => {
  const source = await captureJxaSource('dial');

  // Phone 26 opens the iOS-hosted Keypad window a moment after the press, and
  // the dial path presses it right after the system audio defaults changed.
  // A single fixed redraw sleep refused a Phone that was about to be ready.
  const lateSurface = runDialJxa(source, { keypadSurfaceReadyAfterMs: 1_200 });
  assert.equal(lateSurface.result.ok, true, JSON.stringify(lateSurface.result));
  assert.equal(lateSurface.keypadClicks, 1, 'the reviewed Keypad control is clicked exactly once');
  assert.equal(lateSurface.keypadPresses, 0, 'no AXPress fallback once the click opened the surface');
  assert.ok(lateSurface.clockMs >= 1_200,
    `the child must wait for the asynchronous surface (observed ${lateSurface.clockMs}ms)`);

  // The wait stays bounded: a surface that never appears still fails closed.
  const neverReady = runDialJxa(source, { keypadSurfaceReadyAfterMs: 60_000 });
  assert.deepEqual(neverReady.result, { ok: false, code: 'phone_keypad_surface_unavailable' });
  assert.equal(neverReady.callPresses, 0, 'no Call action may run without the reviewed surface');
  assert.ok(neverReady.clockMs < 20_000,
    `the surface wait must stay bounded (observed ${neverReady.clockMs}ms)`);
});

test('dial opens the Keypad with a mouse press, falling back to AXPress only when the click does not open it', async () => {
  const source = await captureJxaSource('dial');

  // Observed on the physical Phone 26 toolbar: the reviewed Keypad segment
  // reports a successful AXPress and opens nothing, while a real mouse press
  // on the same element reliably opens it. Try the click first so the common
  // case never pays for AXPress's dead window. The mouse press is aimed at
  // the center of that same reviewed element, never at a remembered position.
  const clickHonoured = runDialJxa(source);
  assert.equal(clickHonoured.result.ok, true, JSON.stringify(clickHonoured.result));
  assert.equal(clickHonoured.keypadClicks, 1, 'the mouse press is tried first');
  assert.equal(clickHonoured.keypadPresses, 0, 'no AXPress fallback once the click opened the surface');
  assert.deepEqual(clickHonoured.clickedPoints, [{ x: 778.5, y: 273 }]);
  assert.equal(clickHonoured.fieldText, PHONE);
  assert.equal(clickHonoured.callPresses, 1);

  // A build whose click does not open the popover still falls back to the
  // semantic action rather than failing.
  const clickIgnored = runDialJxa(source, { keypadOpensOnClick: false });
  assert.equal(clickIgnored.result.ok, true, JSON.stringify(clickIgnored.result));
  assert.equal(clickIgnored.keypadClicks, 1, 'the click is still attempted first');
  assert.equal(clickIgnored.keypadPresses, 1, 'AXPress runs only once the click failed to open the surface');
  assert.equal(clickIgnored.fieldText, PHONE);
  assert.equal(clickIgnored.callPresses, 1);

  // Neither gesture opening it still fails closed, with no target entered.
  const neitherWorks = runDialJxa(source, { keypadOpensOnPress: false, keypadOpensOnClick: false });
  assert.deepEqual(neitherWorks.result, { ok: false, code: 'phone_keypad_surface_unavailable' });
  assert.equal(neitherWorks.callPresses, 0);
  assert.equal(neitherWorks.digitPresses, 0);
});

test('hangup requires a continuous post-click idle interval before returning ended', async () => {
  const source = await captureJxaSource('hangup');

  const immediateIdle = runHangupJxa(source, ({ clicked, endCall }) => (clicked ? [] : [endCall]));
  assert.deepEqual(immediateIdle.result, { ok: true, state: 'ended' });
  assert.equal(immediateIdle.clicks, 1);
  assert.ok(immediateIdle.clockMs >= 3_000 && immediateIdle.clockMs < 8_000);

  const transientControl = runHangupJxa(source, ({ clockMs, clicked, endCall }) => {
    if (!clicked) return [endCall];
    if (clockMs < 1_500) return [];
    if (clockMs < 2_400) return [endCall];
    return [];
  });
  assert.deepEqual(transientControl.result, { ok: true, state: 'ended' });
  assert.ok(transientControl.clockMs >= 5_400,
    'a transient semantic call control must reset the continuous-idle clock');
});

test('hangup remains blocked only while the semantic End Call control persists', async () => {
  const source = await captureJxaSource('hangup');

  const persistentEnd = runHangupJxa(source, ({ endCall }) => [endCall]);
  assert.deepEqual(persistentEnd.result, { ok: false, code: 'phone_hangup_unverified' });
  assert.equal(persistentEnd.clicks, 1);
  assert.ok(persistentEnd.clockMs >= 8_000);

  const timerOnly = runHangupJxa(source, ({ clicked, endCall, timer }) => (clicked ? [timer] : [endCall]));
  assert.deepEqual(timerOnly.result, { ok: true, state: 'ended' });
  assert.equal(timerOnly.clicks, 1);
  assert.ok(timerOnly.clockMs >= 3_000 && timerOnly.clockMs < 8_000);
});

test('Recents Timestamp never proves a connection or substitutes for an observed semantic hangup', async () => {
  const monitorSource = await captureJxaSource('monitor');
  const falseConnection = runHangupJxa(
    monitorSource,
    ({ recentTimestamp }) => [recentTimestamp],
  );
  assert.deepEqual(falseConnection.result, { ok: false, code: 'phone_connection_timeout' });
  assert.ok(falseConnection.clockMs >= 80_000 && falseConnection.clockMs < 90_000,
    'the JXA monitor should use most of its 90-second child deadline while reserving exit headroom');

  const localizedRecentsClock = uiElement({
    role: 'AXStaticText',
    name: '1:23',
    identifier: '',
    axIdentifier: 'LocalizedRowTime',
  });
  const falseLocalizedConnection = runHangupJxa(
    monitorSource,
    ({ endCall }) => [endCall],
    { recentsElements: [localizedRecentsClock] },
  );
  assert.deepEqual(falseLocalizedConnection.result, { ok: false, code: 'phone_connection_timeout' });

  const realConnection = runHangupJxa(
    monitorSource,
    ({ endCall, timer }) => [endCall, timer],
  );
  assert.deepEqual(realConnection.result, { ok: true, state: 'connected' });

  const hangupSource = await captureJxaSource('hangup');
  // Phone 26 exposes no End Call control at all: a Continuity call runs as
  // FaceTime Audio and its live controls belong to NotificationCenter. With
  // neither that banner nor a semantic control present for a continuous
  // interval, there is no call left to end, and reporting unverified here
  // would strand the audio lease and native interlock permanently. Nothing is
  // pressed on this path.
  const idleRecents = runHangupJxa(
    hangupSource,
    ({ recentTimestamp }) => [recentTimestamp],
  );
  assert.deepEqual(idleRecents.result, { ok: true, state: 'ended' });
  assert.equal(idleRecents.clicks, 0);

  const arbitraryClock = uiElement({
    role: 'AXStaticText',
    name: '1:23',
    identifier: '',
    axIdentifier: 'LocalizedRowTime',
  });
  const idleWithArbitraryClock = runHangupJxa(hangupSource, () => [arbitraryClock]);
  assert.deepEqual(idleWithArbitraryClock.result, { ok: true, state: 'ended' });
  assert.equal(idleWithArbitraryClock.clicks, 0,
    'a clock-shaped label is still never a control and is never pressed');
});

test('missing semantic End Call proof retains the system audio lease during cleanup', async () => {
  const route = fakeSystemAudioRoute();
  const { runner } = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    fakeChild({ output: JSON.stringify({ ok: false, code: 'phone_hangup_unverified' }) }),
  ], {}, route);

  assert.deepEqual(await runner.dial(PHONE), { ok: true, state: 'dialing' });
  assert.deepEqual(await runner.hangup(), { ok: false, code: 'phone_hangup_unverified' });
  assert.deepEqual(route.calls, [['prepare']],
    'an ambiguous live call must keep the exact BlackHole lease until semantic cleanup succeeds');
});

test('connection monitor requires continuous idle and survives a transient missing End Call snapshot', async () => {
  const source = await captureJxaSource('monitor');

  const transientGap = runHangupJxa(source, ({ clockMs, endCall, timer }) => {
    if (clockMs < 1_000) return [endCall];
    if (clockMs < 3_000) return [];
    return [endCall, timer];
  });
  assert.deepEqual(transientGap.result, { ok: true, state: 'connected' });
  assert.ok(transientGap.clockMs >= 3_000,
    'one missing redraw snapshot must not become terminal idle evidence');

  const continuousIdle = runHangupJxa(source, ({ clockMs, endCall }) => (
    clockMs < 1_000 ? [endCall] : []
  ));
  assert.deepEqual(continuousIdle.result, { ok: true, state: 'ended' });
  assert.ok(continuousIdle.clockMs >= 4_000,
    'ended requires three continuous seconds without the semantic control after it was observed');
});

test('end monitor never infers a real call end from missing Phone controls', async () => {
  const source = await captureJxaSource('monitor_end');

  const immediateIdle = runHangupJxa(source, () => []);
  assert.deepEqual(immediateIdle.result, { ok: false, code: 'phone_end_timeout' });
  assert.equal(immediateIdle.clicks, 0, 'the observer must never end the call itself');
  assert.ok(immediateIdle.clockMs >= 135_000,
    'a missing accessibility surface must not restore the live call route');

  const transientTimer = runHangupJxa(source, ({ clockMs, timer }) => {
    if (clockMs < 1_500) return [];
    if (clockMs < 2_400) return [timer];
    return [];
  });
  assert.deepEqual(transientTimer.result, { ok: false, code: 'phone_end_timeout' });
  assert.equal(transientTimer.clicks, 0);
  assert.ok(transientTimer.clockMs >= 135_000,
    'timer text without End Call must not manufacture a terminal call state');

  const dial = fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) });
  const incompatible = fakeChild({ output: JSON.stringify({ ok: true, state: 'connected' }) });
  const { runner } = runnerHarness([dial, incompatible]);
  await runner.dial(PHONE);
  await assert.rejects(
    runner.monitorEnd(),
    expectAutomationCode('phone_automation_invalid_result'),
  );
});

test('stale reconciliation requires continuous idle and never clicks Phone controls', async () => {
  const source = await captureJxaSource('reconcile_idle');

  const immediateIdle = runHangupJxa(source, () => []);
  assert.deepEqual(immediateIdle.result, { ok: true, state: 'ended' });
  assert.equal(immediateIdle.clicks, 0);
  assert.ok(immediateIdle.clockMs >= 3_000 && immediateIdle.clockMs < 8_000);

  const transientControl = runHangupJxa(source, ({ clockMs, endCall }) => {
    if (clockMs < 1_500) return [];
    if (clockMs < 2_400) return [endCall];
    return [];
  });
  assert.deepEqual(transientControl.result, { ok: true, state: 'ended' });
  assert.equal(transientControl.clicks, 0);
  assert.ok(transientControl.clockMs >= 5_400,
    'a visible semantic control must reset the reconciliation idle clock');

  const active = runHangupJxa(source, ({ endCall }) => [endCall]);
  assert.deepEqual(active.result, { ok: false, code: 'phone_reconcile_unverified' });
  assert.equal(active.clicks, 0);
  assert.ok(active.clockMs >= 8_000);
});

test('records a bounded, target-free diagnostic line for every accessibility command', async () => {
  const harness = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    fakeChild({ output: JSON.stringify({ ok: false, code: 'phone_connection_timeout' }) }),
  ]);

  await harness.runner.dial(PHONE);
  const monitor = await harness.runner.monitor();
  assert.deepEqual(monitor, { ok: false, code: 'phone_connection_timeout' });

  const events = harness.logLines.map((line) => line.event);
  assert.deepEqual(events, ['audio_route_leased', 'jxa_result', 'jxa_result']);
  const dialLine = harness.logLines[1];
  assert.equal(dialLine.command, 'dial');
  assert.equal(dialLine.ok, true);
  assert.equal(dialLine.state, 'dialing');
  assert.equal(typeof dialLine.ms, 'number');
  assert.equal(harness.logLines[2].code, 'phone_connection_timeout');
  assert.ok(harness.logLines.every((line) => !JSON.stringify(line).includes(PHONE)));
});

test('keeps a live accessibility snapshot digit-free and bounded', async () => {
  const child = fakeChild({ output: JSON.stringify({ ok: true, state: 'connected' }), autoExit: false });
  const harness = runnerHarness([
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
    child,
  ]);
  await harness.runner.dial(PHONE);
  const monitoring = harness.runner.monitor();
  // monitor()'s own runJxa() call now also awaits the permission-free
  // Phone-ensure step before runJxaChild() spawns/wires up this child --
  // flush that first, or these events fire on a child with no listeners
  // registered yet and are lost, hanging `monitoring` forever.
  await new Promise((resolve) => setImmediate(resolve));
  child.stderr.emit('data', Buffer.from(`CORTEX_PHONE_EVIDENCE:${JSON.stringify({
    end: true,
    items: [{ r: 'AXStaticText', t: '#:##', v: true, e: true }],
  })}\n`));
  child.stdout.emit('data', Buffer.from(JSON.stringify({ ok: true, state: 'connected' })));
  child.emit('exit', 0);
  await monitoring;

  const sample = harness.logLines.find((line) => line.event === 'phone_ax_sample');
  assert.ok(sample, 'a monitor snapshot must reach the diagnostics log');
  assert.equal(sample.command, 'monitor');
  assert.equal(sample.end, true);
  assert.deepEqual(sample.items, [{ r: 'AXStaticText', t: '#:##', v: true, e: true }]);
  assert.ok(!/[0-9]/.test(JSON.stringify(sample.items)));
});

test('every accessibility program compiles, including direct-tel preparation and the monitor snapshot path', async () => {
  for (const command of ['probe', 'prepare', 'dial', 'monitor', 'monitor_end', 'reconcile_idle', 'hangup']) {
    const source = await captureJxaSource(command);
    assert.doesNotThrow(() => new vm.Script(source), `${command} must be a valid program`);
    assert.ok(source.includes('CORTEX_PHONE_EVIDENCE:'));
    assert.ok(!/\+\d{6,}/.test(source.replace(/REQUEST = .*/, '')));
  }
});

// System Events exposes `windows` both as an indexable list and as a callable
// accessor. The fixture must behave the same way or a multi-window traversal
// silently sees nothing.
function callableList(list) {
  const accessor = () => list;
  list.forEach((item, index) => { accessor[index] = item; });
  Object.defineProperty(accessor, 'length', { value: list.length });
  return accessor;
}

function runWithCallBanner(source, {
  banner = true,
  phoneChildren = () => [],
  phoneEndButton = false,
  bannerCallLabel = 'FaceTimeAudio -',
  bannerCallLabelField = 'name',
  bannerEndButton = false,
  bannerDirectEndButton = false,
  bannerInSecondaryWindow = false,
  bannerEndPadding = 0,
  faceTimeEndButton = false,
  faceTimeRunning = true,
  forbidNotificationCenterAccessWhileLive = false,
  forbidPhoneAccessWhileLive = false,
  forbidFaceTimeAccessibilityWhileLive = false,
} = {}) {
  // Measured Phone 26 shape: Phone's own window holds only the Calls list,
  // while NotificationCenter owns the live FaceTime Audio call surface.
  let clockMs = 0;
  let clicks = 0;
  const recentsSurface = uiElement({
    identifier: '',
    axIdentifier: 'RecentsTabCollectionView',
    children: () => [uiElement({ role: 'AXStaticText', name: '12:15', identifier: '', axIdentifier: 'Timestamp' })],
  });
  let live = banner;
  const endButton = (label) => uiElement({
    role: 'AXButton',
    name: label,
    axPress: () => { clicks += 1; live = false; return true; },
  });
  const phoneRoot = treeElement();
  installElementAt(phoneRoot, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], recentsSurface);
  installElementAt(phoneRoot, [2], uiElement({ children: () => phoneChildren({ clockMs }) }));
  if (phoneEndButton) phoneRoot.buttons = () => [endButton('End Call')];
  const phoneProcess = { windows: callableList([phoneRoot]), menuBars: [] };
  const bannerCallKind = uiElement({
    role: 'AXStaticText',
    ...(bannerCallLabelField === 'description'
      ? { description: bannerCallLabel }
      : { name: bannerCallLabel }),
  });
  const bannerEnd = bannerEndButton ? endButton('End') : null;
  const bannerWindow = uiElement({
    children: () => [
      uiElement({ role: 'AXStaticText', name: 'Cc M Cute Sunshine' }),
      bannerCallKind,
      uiElement({ role: 'AXStaticText', name: '0:42' }),
      ...Array.from({ length: bannerEndPadding }, () => uiElement()),
      ...(bannerEnd ? [bannerEnd] : []),
    ],
  });
  if (bannerDirectEndButton && bannerEnd) bannerWindow.buttons = () => [bannerEnd];
  const secondaryNotificationWindow = uiElement({
    children: () => [uiElement({ role: 'AXStaticText', name: 'No Events Today' })],
  });
  const faceTimeWindow = uiElement({
    children: () => [
      uiElement({ role: 'AXButton', name: 'Change Background' }),
      ...(faceTimeEndButton ? [endButton('End Call')] : []),
    ],
  });
  const notificationCenter = { windows: callableList([]), menuBars: [] };
  Object.defineProperty(notificationCenter, 'windows', {
    get: () => callableList(live
      ? (bannerInSecondaryWindow ? [secondaryNotificationWindow, bannerWindow] : [bannerWindow])
      : []),
  });
  const faceTime = { windows: callableList([faceTimeWindow]), menuBars: [] };
  const systemEvents = {
    processes: {
      byName: (name) => {
        if (live && name === 'NotificationCenter' && forbidNotificationCenterAccessWhileLive) {
          throw new Error('notification_center_ax_tree_accessed_while_live_phone_end_present');
        }
        if (live && name === 'Phone' && forbidPhoneAccessWhileLive) {
          throw new Error('phone_ax_tree_accessed_while_live_banner_present');
        }
        if (live && name === 'FaceTime' && forbidFaceTimeAccessibilityWhileLive) {
          throw new Error('facetime_ax_tree_accessed_while_live_banner_present');
        }
        return name === 'NotificationCenter'
          ? notificationCenter
          : name === 'FaceTime' ? faceTime : phoneProcess;
      },
    },
    keyCode: () => undefined,
  };
  let quits = 0;
  const faceTimeApplication = {
    includeStandardAdditions: false,
    running: () => faceTimeRunning,
    quit: () => { quits += 1; live = false; return true; },
  };
  const serialized = vm.runInNewContext(source, {
    Application: (name) => (name === 'FaceTime' ? faceTimeApplication : systemEvents),
    Date: { now: () => clockMs },
    delay: (seconds) => { clockMs += seconds * 1000; },
    console: { log: () => undefined },
    ObjC: { import: () => undefined },
    $: () => null,
  }, { timeout: 1_000 });
  return { result: JSON.parse(serialized), clockMs, clicks, quits };
}

test('the NotificationCenter live-call banner proves connection when Phone exposes no End Call control', async () => {
  const monitorSource = await captureJxaSource('monitor');
  const connected = runWithCallBanner(monitorSource);
  assert.deepEqual(connected.result, { ok: true, state: 'connected' },
    'a call whose controls live outside Phone must still be observable');

  const noBanner = runWithCallBanner(monitorSource, { banner: false });
  assert.deepEqual(noBanner.result, { ok: false, code: 'phone_connection_timeout' },
    'an absent banner is never a connection');
});

test('a NotificationCenter banner reaches its nested semantic End control through the reviewed content hint', async () => {
  const options = {
    bannerCallLabel: 'Phone call',
    bannerCallLabelField: 'description',
  };
  const monitorSource = await captureJxaSource('monitor');
  const connected = runWithCallBanner(monitorSource, options);
  assert.deepEqual(connected.result, { ok: true, state: 'connected' },
    'a banner description must still be a bounded call-kind proof');

  const hangupSource = await captureJxaSource('hangup');
  const ended = runWithCallBanner(hangupSource, {
    ...options,
    bannerEndButton: true,
    // Root plus the three static labels and this padding puts End after the
    // old 80-node cap but inside the reviewed 120-node NotificationCenter cap.
    bannerEndPadding: 94,
  });
  assert.deepEqual(ended.result, { ok: true, state: 'ended' });
  assert.equal(ended.clicks, 1, 'the exact nested semantic End control is pressed once');
  const hint = hangupSource.lastIndexOf('pressHintedPrimaryNotificationEndCallControl()');
  const tree = hangupSource.lastIndexOf("pressPrimaryEndCallControlIn('NotificationCenter')");
  assert.ok(hint >= 0 && hint < tree,
    'the reviewed entireContents hint must run before the expensive NotificationCenter tree fallback');
  assert.match(hangupSource, /window\.entireContents\(\)/,
    'the shortcut materializes the nested system tree once instead of walking every branch');

  const ringingEndControl = runWithCallBanner(monitorSource, {
    // Continuity exposes this End control before the recipient answers. It is
    // valid only for authorized hangup, never for the pre-answer connection
    // gate: otherwise ringback reaches the AI as the first user turn.
    bannerCallLabel: 'Unrelated notification',
    bannerEndButton: true,
    bannerEndPadding: 94,
  });
  assert.deepEqual(ringingEndControl.result, { ok: false, code: 'phone_connection_timeout' },
    'an End control alone must not prove that the recipient answered');
});

test('the direct Phone End control preempts NotificationCenter tree traversal', async () => {
  const hangupSource = await captureJxaSource('hangup');
  const ended = runWithCallBanner(hangupSource, {
    phoneEndButton: true,
    forbidNotificationCenterAccessWhileLive: true,
  });
  assert.deepEqual(ended.result, { ok: true, state: 'ended' });
  assert.equal(ended.clicks, 1, 'the exact semantic Phone End control is pressed once');
  assert.ok(
    hangupSource.indexOf("pressDirectEndCallControlIn('Phone', 4)")
      < hangupSource.indexOf("pressPrimaryEndCallControlIn('NotificationCenter')"),
    'Phone direct-button lookup must remain ahead of the expensive NotificationCenter tree crawl',
  );
});

test('a direct End control in a secondary NotificationCenter window preempts its tree traversal', async () => {
  const hangupSource = await captureJxaSource('hangup');
  const ended = runWithCallBanner(hangupSource, {
    bannerEndButton: true,
    bannerDirectEndButton: true,
    bannerInSecondaryWindow: true,
  });
  assert.deepEqual(ended.result, { ok: true, state: 'ended' });
  assert.equal(ended.clicks, 1, 'the exact semantic NotificationCenter End control is pressed once');
  const phoneDirect = hangupSource.indexOf("pressDirectEndCallControlIn('Phone', 4)");
  const notificationDirect = hangupSource.indexOf("pressDirectEndCallControlIn('NotificationCenter', 6)");
  const notificationTree = hangupSource.indexOf("pressPrimaryEndCallControlIn('NotificationCenter')");
  assert.ok(phoneDirect < notificationDirect && notificationDirect < notificationTree,
    'all reviewed direct controls must be considered before the NotificationCenter tree crawl');
});

test('the live NotificationCenter monitor does not traverse Phone', async () => {
  const monitorSource = await captureJxaSource('monitor');
  const connected = runWithCallBanner(monitorSource, { forbidPhoneAccessWhileLive: true });
  assert.deepEqual(connected.result, { ok: true, state: 'connected' });

  const endMonitorSource = await captureJxaSource('monitor_end');
  const stillLive = runWithCallBanner(endMonitorSource, { forbidPhoneAccessWhileLive: true });
  assert.deepEqual(stillLive.result, { ok: false, code: 'phone_end_timeout' });

  const reconcileSource = await captureJxaSource('reconcile_idle');
  const unresolved = runWithCallBanner(reconcileSource, { forbidPhoneAccessWhileLive: true });
  assert.deepEqual(unresolved.result, { ok: false, code: 'phone_reconcile_unverified' });
});

test('the explicit development quit gate is used only after a semantic banner-control search', async () => {
  const hangupSource = await captureJxaSource('hangup', { quitFaceTimeToEnd: true });
  const viaSemanticBanner = runWithCallBanner(hangupSource, {
    bannerEndButton: true,
    forbidFaceTimeAccessibilityWhileLive: true,
  });
  assert.deepEqual(viaSemanticBanner.result, { ok: true, state: 'ended' });
  assert.equal(viaSemanticBanner.clicks, 1);
  assert.equal(viaSemanticBanner.quits, 0,
    'the development owner fallback must not preempt a semantic End Call control');

  const ended = runWithCallBanner(hangupSource, {
    forbidFaceTimeAccessibilityWhileLive: true,
  });
  assert.deepEqual(ended.result, { ok: true, state: 'ended' });
  assert.equal(ended.clicks, 0);
  assert.equal(ended.quits, 1);
  assert.ok(
    hangupSource.indexOf("pressPrimaryEndCallControlIn('NotificationCenter')")
      < hangupSource.indexOf('if (QUIT_FACETIME_TO_END &&'),
    'the development owner fallback must not skip a semantic End Call control',
  );
  const quitStart = hangupSource.indexOf('if (QUIT_FACETIME_TO_END');
  const quitBranch = hangupSource.slice(
    quitStart,
    hangupSource.indexOf("if (deepBannerLive) {\n    dumpAllWindows('hangup_no_control')", quitStart),
  );
  assert.match(quitBranch, /waitForLiveCallBannerAbsence\(\)/,
    'an owner quit must use the wider idle proof when NotificationCenter redraws');
  assert.doesNotMatch(quitBranch, /waitForPrimaryLiveCallBannerAbsence\(\)/,
    'a stale primary banner must not make a successful owner quit look live');

  const noFaceTimeHost = runWithCallBanner(hangupSource, {
    faceTimeRunning: false,
    forbidFaceTimeAccessibilityWhileLive: true,
  });
  assert.deepEqual(noFaceTimeHost.result, { ok: false, code: 'phone_hangup_unverified' });
  assert.equal(noFaceTimeHost.quits, 0,
    'a quit accepted for a non-running FaceTime process would be a false hangup success');
});

test('a live banner keeps cleanup locked, and its absence releases the interlock', async () => {
  const hangupSource = await captureJxaSource('hangup');
  const live = runWithCallBanner(hangupSource);
  assert.deepEqual(live.result, { ok: false, code: 'phone_hangup_unverified' },
    'a live call this adapter cannot end must stay locked and visible to the user');
  assert.equal(live.clicks, 0);

  const ended = runWithCallBanner(hangupSource, { banner: false });
  assert.deepEqual(ended.result, { ok: true, state: 'ended' });
});

test('press-only dial acceptance is opt-in and never implied', async () => {
  const strict = runnerHarness([fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })]);
  await strict.runner.dial(PHONE);
  assert.match(strict.spawnCalls[0].child.source, /ACCEPT_PRESS_ONLY_DIAL = false/);

  const spawnCalls = [];
  const queue = [fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) })];
  const runner = createMacosPhoneAutomationRunner({
    sourceEnv: {},
    systemAudioRoute: fakeSystemAudioRoute(),
    acceptPressOnlyDial: true,
    execFile: (file, args, options, callback) => {
      if (file === '/usr/bin/pgrep') { callback(null, '4242\n'); return; }
      callback(null, '');
    },
    spawn(executable, args, options) {
      const child = queue.shift();
      spawnCalls.push({ executable, args, options, child });
      return child;
    },
  });
  await runner.dial(PHONE);
  assert.match(spawnCalls[0].child.source, /ACCEPT_PRESS_ONLY_DIAL = true/);
});

test('press-only monitor uses only the shallow NotificationCenter gate before Realtime can unmute', async () => {
  const source = await captureJxaSource('monitor', { acceptPressOnlyDial: true });
  const monitorStart = source.indexOf('function monitorCall()');
  const strictFallback = source.indexOf('let sawCallSurface = false;', monitorStart);
  assert.ok(monitorStart >= 0 && strictFallback > monitorStart);
  const fastPath = source.slice(monitorStart, strictFallback);
  assert.match(fastPath, /if \(ACCEPT_PRESS_ONLY_DIAL\)/);
  assert.match(fastPath, /observedLiveCallBanner\('monitor_banner', false\)/);
  assert.doesNotMatch(fastPath, /phoneProcess\(|boundedProcessElements\(/,
    'the pre-answer hot path must not walk Phone\'s stale tree');

  const connected = runWithCallBanner(source, { forbidPhoneAccessWhileLive: true });
  assert.deepEqual(connected.result, { ok: true, state: 'connected' });
});

test('the agent can end a call through the banner or the FaceTime window', async () => {
  const hangupSource = await captureJxaSource('hangup');

  const viaBanner = runWithCallBanner(hangupSource, { bannerEndButton: true });
  assert.deepEqual(viaBanner.result, { ok: true, state: 'ended' },
    'a semantic End control on the banner must end the call Cortex placed');
  assert.equal(viaBanner.clicks, 1, 'exactly one semantic press');

  const viaFaceTime = runWithCallBanner(hangupSource, { faceTimeEndButton: true });
  assert.deepEqual(viaFaceTime.result, { ok: true, state: 'ended' },
    'the FaceTime call window is the second place this call can be ended');
  assert.equal(viaFaceTime.clicks, 1);

  const viaPhoneWindow = runWithCallBanner(hangupSource, { phoneEndButton: true });
  assert.deepEqual(viaPhoneWindow.result, { ok: true, state: 'ended' },
    'a semantic End control in a secondary Phone window must win before the owner fallback');
  assert.equal(viaPhoneWindow.clicks, 1);

  // With no end control anywhere, a live call stays locked rather than being
  // reported as ended, and nothing is pressed.
  const stillLive = runWithCallBanner(hangupSource);
  assert.deepEqual(stillLive.result, { ok: false, code: 'phone_hangup_unverified' });
  assert.equal(stillLive.clicks, 0);
});

test('a live call is recognised by the macOS 27 line label as well as a bare timer', async () => {
  const source = await captureJxaSource('probe');
  const start = source.indexOf('function isElapsedCallLabel');
  const end = source.indexOf('function bannerHasLiveCallSignals', start);
  assert.ok(start > 0 && end > start);
  const isElapsed = new vm.Script(`${source.slice(start, end)}; isElapsedCallLabel`).runInNewContext({});
  for (const label of ['0:12', '00:12', '1:02:03', 'From Your iPhone - 0:12', 'Your iPhone – 12:40']) {
    assert.equal(isElapsed(label), true, label);
  }
  for (const label of ['From Your iPhone', 'Your iPhone - Calling…', 'Meeting - 10:30', 'iPhone backup at 10:30']) {
    assert.equal(isElapsed(label), false, label);
  }
});

test('the macOS 27 call line is read by its fixed path without walking the banner', async () => {
  const source = await captureJxaSource('probe');
  const start = source.indexOf('function macos27CallLineLabel');
  const end = source.indexOf('function fastLiveCallBanner', start);
  assert.ok(start > 0 && end > start);
  const read = new vm.Script(
    `const text = (run) => { try { return String(run() ?? ''); } catch (_) { return ''; } };`
    + `${source.slice(start, end)}; macos27CallLineLabel`,
  ).runInNewContext({});
  let window = { uiElements: [null, null, { description: () => ' Your iPhone - 0:07 ' }] };
  window = { uiElements: [null, null, window] };
  for (let depth = 0; depth < 11; depth += 1) window = { uiElements: [window] };
  assert.equal(read(window), 'Your iPhone - 0:07');
  assert.equal(read({ uiElements: [] }), '', 'another layout falls back to the bounded walk');
});

test('an inbound scan is stopped for a real command instead of failing it', async () => {
  const watchChild = fakeChild({ autoExit: false });
  const { runner, spawnCalls } = runnerHarness([
    watchChild,
    fakeChild({ output: JSON.stringify({ ok: true, state: 'dialing' }) }),
  ]);
  const watching = runner.watchInbound();
  await new Promise((resolve) => setImmediate(resolve));
  const dialing = runner.dial(PHONE);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await watching, { ok: true, state: 'idle' });
  watchChild.emit('exit', 9);
  watchChild.emit('close', 9);
  assert.deepEqual(await dialing, { ok: true, state: 'dialing' });
  assert.equal(spawnCalls.length, 2);
});
