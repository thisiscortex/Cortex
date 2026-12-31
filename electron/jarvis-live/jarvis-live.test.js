'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createApi, readCodexAuth, accountState } = require('./api');
const { sessionConfig } = require('./signaling');
const { createStore } = require('./store');
const { createConnector } = require('./connector');
const { createCallGate } = require('./call-gate');
const { createEventReader } = require('./events');
const { answerRpc, toolsForPlatform, validArguments } = require('./mcp');
const { messagesSince } = require('./conversation');
const { createActionLog } = require('./actions');
const { createJarvisLive } = require('./service');
const { registerJarvisLiveIpc } = require('./ipc');
const { createHands } = require('./hands');
const { matchApp, listApps, listWindowsApps, launchWindowsApp } = require('./apps');
const { parseKey } = require('./keys');
const { orderedDisplays, videoLayout } = require('./screens');

const temporaryFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-live-')), 'state.json');

/** A ChatGPT account that remembers connectors and replays tunnel commands. */
function fakeServer() {
  const server = { patched: [], apps: new Set(), links: new Set(), names: new Set(), installed: [], commands: [], responses: [], calls: [], account: 'a1', failLink: false, polls: 0, needPoll: true };
  let created = 0;
  server.fetch = async (url, { method, body, signal }) => {
    server.calls.push(`${method} ${url}`);
    const reply = (status, data) => ({ status, text: async () => (data === undefined ? '' : JSON.stringify(data)) });
    if (url.endsWith('ps/plugins/installed')) return reply(200, { plugins: server.installed.filter((item) => server.apps.has(item.canonical_app_id)) });
    if (url.endsWith('browser-use/sessions')) return reply(201, { tunnel_id: 'tunnel_1', base_url: 'https://api.openai.com' });
    if (url.includes('/poll?')) {
      server.polls += 1;
      if (server.commands.length) return reply(200, { commands: [server.commands.shift()] });
      await new Promise((resolve) => { const t = setTimeout(resolve, 10); signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true }); });
      return { status: 204, text: async () => '' };
    }
    if (url.endsWith('/response')) { server.responses.push(JSON.parse(body)); return reply(200, {}); }
    if (url.endsWith('/sentinel/chat-requirements')) return reply(200, { token: 'sentinel-test-token' });
    if (url.endsWith('aip/connectors/mcp')) { if (server.needPoll && !server.polls) return reply(424, {}); server.polls = 0; const { name } = JSON.parse(body); if (server.names.has(name)) return reply(409, {}); server.names.add(name); const id = `app_${++created}`; server.apps.add(id); server.installed.push({ canonical_app_id: id, release: { display_name: name } }); return reply(200, { connector: { id } }); }
    if (url.endsWith('/conversation/conv_1')) return reply(200, { current_node: 'msg_1', title: 'Jarvis HUD' });
    if (url.endsWith('links/noauth')) {
      if (server.failLink) return reply(500, {});
      const id = `link_${created}`; server.links.add(id); return reply(200, { id });
    }
    const match = /aip\/connectors\/(links\/)?([^/]+)$/.exec(url);
    if (match) {
      const set = match[1] ? server.links : server.apps;
      if (method === 'PATCH') { server.patched.push([match[2], JSON.parse(body).apps_privacy_control]); return reply(200, {}); }
      if (method === 'DELETE') return reply(set.delete(match[2]) ? 200 : 404, {});
      return reply(set.has(match[2]) ? 200 : 404, { actions: [{ name: 'click' }] });
    }
    return reply(404, {});
  };
  server.api = createApi({
    readAuth: () => ({ token: 't', accountId: server.account }),
    readDevice: () => '00000000-0000-4000-8000-000000000001',
    fetchImpl: server.fetch,
  });
  return server;
}

const delta = (value, extra = {}) => JSON.stringify({ data: JSON.stringify({ payload: { type: 'chat_message_delta', delta: { v: value, ...extra } } }) });
const toolCall = (id, link, name, args) => delta({ message: { id, author: { role: 'assistant' }, recipient: 'api_tool.call_tool', content: { text: JSON.stringify({ path: `/c/${link}/${name}`, args }) } } }, { o: 'add', p: '' });
const command = (id, name, args) => ({ request_id: `r${id}`, channel: 'main', jsonrpc: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } });
const until = async (check) => { for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10)); assert.ok(check(), 'timed out'); };

test('only an announced command runs, once, with the same arguments', async () => {
  const gate = createCallGate({ waitMs: 20 });
  assert.equal(await gate.authorize('click', { x: 1, y: 2 }), false); // no call
  gate.open('link_1');
  gate.announce({ path: '/c/link_other/click', args: { x: 1, y: 2 } });
  assert.equal(await gate.authorize('click', { x: 1, y: 2 }), false);
  gate.announce({ path: '/c/link_1/click', args: { x: 1, y: 2 } });
  assert.equal(await gate.authorize('click', { x: 1, y: 3 }), false);
  assert.equal(await gate.authorize('click', { y: 2, x: 1 }), true);
  assert.equal(await gate.authorize('click', { x: 1, y: 2 }), false);
  const late = gate.authorize('click', { x: 5, y: 5 });
  gate.announce({ path: '/c/link_1/click', args: { x: 5, y: 5 } });
  assert.equal(await late, true);
  const pending = gate.authorize('click', { x: 6, y: 6 });
  gate.close();
  assert.equal(await pending, false);
});

test('announcements expire', async () => {
  let time = 0;
  const gate = createCallGate({ waitMs: 5, ttlMs: 100, now: () => time });
  gate.open('l');
  gate.announce({ path: 'l/click', args: {} });
  time = 101;
  assert.equal(await gate.authorize('click', {}), false);
});

test('tool calls and approvals are read from deltas, including streamed text', () => {
  const calls = [];
  const approvals = [];
  const read = createEventReader({ onToolCall: (c) => calls.push(c), onApproval: (a) => approvals.push(a) });
  const text = JSON.stringify({ path: '/c/link_1/type_text', args: { text: 'hi' } });
  read(delta({ message: { id: 'm1', author: { role: 'assistant' }, recipient: 'api_tool.call_tool', content: { text: text.slice(0, 10) } } }, { o: 'add', p: '' }));
  assert.equal(calls.length, 0);
  read(delta(text.slice(10), { o: 'append', p: '/message/content/text' }));
  read(delta([{ p: '/message/status', o: 'replace', v: 'finished_successfully' }], { o: 'patch', p: '' }));
  assert.deepEqual(calls, [{ path: '/c/link_1/type_text', args: { text: 'hi' } }]);
  read(toolCall('m2', 'link_1', 'click', { x: 1, y: 1 }).replace('assistant', 'user'));
  assert.equal(calls.length, 1); // only the model's own messages count
  read(delta({ message: { id: 'm3', author: { role: 'tool' }, metadata: { jit_plugin_data: { from_server: { type: 'confirm_action', body: { params: { path: '/a/l/send', args: {} } } } } } } }, { o: 'add', p: '' }));
  assert.equal(approvals.length, 1);
  read('not json');
});

test('MCP answers discover and refuses bad arguments', async () => {
  const discover = await answerRpc({ id: 1, method: 'server/discover' }, async () => '');
  assert.deepEqual(discover.result.supportedVersions, ['2026-07-28']);
  assert.equal(await answerRpc({ method: 'notifications/initialized' }, async () => ''), null);
  const failed = await answerRpc({ id: 2, method: 'tools/call', params: { name: 'click' } }, async () => { throw new Error('no'); });
  assert.equal(failed.result.isError, true);
  assert.equal(validArguments('click', { x: 1.5, y: 1 }), null);
  assert.equal(validArguments('click', { x: 1, y: 1, extra: 1 }), null);
  assert.equal(validArguments('press_key', { key: 5 }), null);
  assert.equal(validArguments('type_text', { text: 'a', submit: 'yes' }), null);
  assert.equal(validArguments('open_url', {}), null);
  assert.match(toolsForPlatform('win32').find((tool) => tool.name === 'open_app').description, /Notepad/);
  assert.match(toolsForPlatform('win32').find((tool) => tool.name === 'press_key').description, /ctrl\+t/);
  assert.doesNotMatch(toolsForPlatform('win32').find((tool) => tool.name === 'open_app').description, /Dock/);
});

test('an interrupted connector create is removed on recovery', async () => {
  const server = fakeServer();
  server.needPoll = false; // the connector alone, without a tunnel
  const store = createStore(temporaryFile());
  const connector = createConnector({ api: server.api, store });
  server.failLink = true;
  await assert.rejects(connector.ensure('tunnel_1'), /Linking/);
  assert.equal(server.apps.size, 1);
  await createConnector({ api: server.api, store }).recover();
  assert.equal(server.apps.size, 0);
  assert.equal(store.read().connector, undefined);
});

test('the install in use keeps the only Jarvis connector of the account', async () => {
  const server = fakeServer();
  server.needPoll = false;
  // Someone else's plugin, and one whose name only starts like ours.
  for (const [id, name] of [['other', 'Google Contacts'], ['probe', 'cortex-jarvis-live-notes']]) {
    server.apps.add(id);
    server.installed.push({ canonical_app_id: id, release: { display_name: name } });
  }
  const one = createConnector({ api: server.api, store: createStore(temporaryFile()) });
  const two = createConnector({ api: server.api, store: createStore(temporaryFile()) });
  const first = await one.ensure('tunnel_one');
  await one.settled();
  const second = await two.ensure('tunnel_two'); // no name clash
  await two.settled();
  assert.deepEqual([...server.apps], ['other', 'probe', second.app]);
  const again = await one.ensure('tunnel_one'); // the first computer is used again
  await one.settled();
  assert.notEqual(again.app, first.app);
  assert.deepEqual([...server.apps], ['other', 'probe', again.app]);
});

test('replacing a connector does not wait for the old one to be deleted', async () => {
  const server = fakeServer();
  server.needPoll = false;
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const fetchImpl = async (url, options) => {
    if (options.method === 'DELETE' && url.endsWith('aip/connectors/app_1')) await slow;
    return server.fetch(url, options);
  };
  const api = createApi({ readAuth: () => ({ token: 't', accountId: 'a' }), readDevice: () => '00000000-0000-4000-8000-000000000001', fetchImpl });
  const connector = createConnector({ api, store: createStore(temporaryFile()) });
  await connector.ensure('tunnel_1', { tools: 'old' });
  const next = await connector.ensure('tunnel_1', { tools: 'new' });
  // Already usable: the old link is gone, its connector is still being deleted.
  assert.deepEqual([next.app, [...server.links], server.apps.has('app_1')], ['app_2', ['link_2'], true]);
  release();
  await connector.settled();
  assert.deepEqual([...server.apps], ['app_2']);
});

test('launch prepares the connector only when an update changed the tools', async () => {
  const server = fakeServer();
  const file = temporaryFile();
  const live = createJarvisLive({ storeFile: file, api: server.api });
  await live.prepare(); // never turned on: nothing to do
  await live.enable();
  const calls = server.calls.length;
  await live.prepare();
  assert.equal(server.calls.length, calls);
  const store = createStore(file);
  store.update({ connector: { ...store.read().connector, tools: 'before-the-update' } });
  await live.prepare();
  assert.equal(server.apps.has('app_2'), true);
  assert.notEqual(createStore(file).read().connector.tools, 'before-the-update');
});

test('enable, call, refuse foreign commands, stop, disable', async () => {
  const server = fakeServer();
  const executed = [];
  const events = [];
  const live = createJarvisLive({
    storeFile: temporaryFile(), api: server.api, gate: createCallGate({ waitMs: 50 }),
    execute: async (name, args) => { executed.push([name, args]); return 'done'; }, emit: (e) => events.push(e),
  });
  await assert.rejects(live.startCall(), /not enabled/);
  await live.enable({ autoApprove: true });
  await live.enable({ autoApprove: true });
  assert.equal(server.apps.size, 1);
  server.commands.push(command(1, 'click', { x: 9, y: 9 })); // queued from another chat
  await live.startCall();
  await until(() => server.responses.length === 1);
  assert.equal(server.responses[0].resp_json.result.isError, true);
  live.event(toolCall('m1', 'link_1', 'click', { x: 1, y: 2 }));
  server.commands.push(command(2, 'click', { x: 1, y: 2 }));
  await until(() => server.responses.length === 2);
  assert.deepEqual(executed, [['click', { x: 1, y: 2 }]]);
  await live.stopCall();
  const polls = server.calls.length;
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(server.calls.length, polls); // nothing polls between calls
  await live.disable();
  assert.deepEqual([server.apps.size, server.links.size, live.status().enabled], [0, 0, false]);
});

test('tools are allowed without asking only when the user chose it', async () => {
  const server = fakeServer();
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api });
  await live.enable();
  assert.deepEqual([server.patched, live.status().autoApprove], [[], false]);
  await live.disable();
  await live.enable({ autoApprove: true });
  assert.deepEqual(server.patched, [['link_2', 'full_access']]);
  server.apps.clear(); // deleted elsewhere: the new link is allowed again
  server.links.clear();
  await live.startCall();
  await live.stopCall();
  assert.deepEqual(server.patched.at(-1), ['link_3', 'full_access']);
  await live.disable();
  await live.enable();
  assert.equal(server.patched.length, 2);
});

test('turning full access off and on again changes nothing on the account', async () => {
  const server = fakeServer();
  const executed = [];
  const live = createJarvisLive({
    storeFile: temporaryFile(), api: server.api, gate: createCallGate({ waitMs: 50 }),
    execute: async (name) => { executed.push(name); return 'done'; },
  });
  await live.enable({ autoApprove: true });
  const calls = server.calls.length;
  await live.enable({ autoApprove: false });
  assert.deepEqual([server.calls.length, live.status().autoApprove], [calls, false]);
  await live.startCall(); // same link, still at full access on the account
  live.event(toolCall('m1', 'link_1', 'click', { x: 1, y: 2 }));
  server.commands.push(command(1, 'click', { x: 1, y: 2 }));
  await until(() => server.responses.length === 1);
  assert.deepEqual([server.responses[0].resp_json.result.isError, executed, [...server.links]], [true, [], ['link_1']]);
  await live.stopCall();
  const after = server.calls.length;
  await live.enable({ autoApprove: true });
  assert.deepEqual([server.calls.length, server.patched.length], [after, 1]);
});

test('a connector deleted elsewhere is recreated, and another account starts clean', async () => {
  const server = fakeServer();
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api });
  await live.enable();
  server.apps.clear();
  server.links.clear();
  await live.startCall();
  assert.equal(server.apps.size, 1);
  await live.stopCall();
  server.account = 'a2';
  await assert.rejects(live.startCall(), /not enabled/);
});

test('IPC rejects untrusted and non-owner senders, and ends the call with its window', async () => {
  const handlers = {};
  const calls = [];
  const keys = [];
  const sent = [];
  const service = { recover: async () => {}, prepare: async () => {}, startCall: async () => calls.push('start'), stopCall: async () => calls.push('stop'), event: () => calls.push('event') };
  let announced = 0;
  registerJarvisLiveIpc({ ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, createService: () => service, isTrustedSender: (e) => e.trusted,
    announceCall: () => { announced += calls.includes('start') ? 0 : 1; }, videoSize: () => ({ width: 1280, height: 800 }), stopShortcut: { register: (fn) => { keys.push(fn); return keys.length < 3; }, unregister: () => calls.push('unregister') } });
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: (_c, e) => sent.push(e.kind), mainFrame: {} });
  assert.equal((await handlers['jarvis-live:start']({ sender: window, trusted: false })).ok, false);
  assert.equal((await handlers['jarvis-live:start']({ sender: window, trusted: true })).ok, true);
  assert.equal(announced, 1); // chat voices are told before the call takes the microphone
  assert.equal((await handlers['jarvis-live:datachannel']({ sender: new EventEmitter(), trusted: true }, {})).ok, false);
  window.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.deepEqual(calls, ['start', 'unregister', 'stop']);
  assert.equal((await handlers['jarvis-live:datachannel']({ sender: window, trusted: true }, {})).ok, false);
  calls.length = 0;
  await handlers['jarvis-live:start']({ sender: window, trusted: true });
  keys[1](); // the stop shortcut ends the call and tells the window to drop its media
  assert.deepEqual([calls, sent], [['start', 'unregister', 'stop'], ['stopped']]);
  assert.match((await handlers['jarvis-live:start']({ sender: window, trusted: true })).error, /shortcut is taken/);
});

test('spoken and typed lines are reported for the chat that opened Jarvis', async () => {
  const handlers = {};
  const lines = [];
  let emit;
  const service = { recover: async () => {}, prepare: async () => {}, stopCall: async () => {}, sendText: async () => ({ id: 'streaming-assistant', text: 'Yes.' }) };
  registerJarvisLiveIpc({ ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, createService: (send) => { emit = send; return service; },
    isTrustedSender: () => true, videoSize: () => null, stopShortcut: { register: () => true, unregister: () => {} },
    onLine: ({ id, ...line }) => { assert.ok(id); lines.push(line); } });
  emit({ kind: 'message', id: 'm1', role: 'user', text: 'Can you hear me', voice: true });
  emit({ kind: 'message', id: 'streaming-assistant', role: 'assistant', text: 'Ye', voice: false });
  await handlers['jarvis-live:send']({ sender: {} }, { text: ' hello ' });
  assert.deepEqual(lines, [{ role: 'user', text: 'Can you hear me' }, { role: 'user', text: 'hello' }, { role: 'assistant', text: 'Yes.' }]);
});

function testHands(overrides = {}) {
  const performed = [];
  const hands = createHands({
    perform: async (name, args) => { performed.push([name, args]); },
    getDisplays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1600 } }],
    getCursor: () => ({ x: 500, y: 500 }),
    getFocusedOwnBounds: () => null,
    getFrontmost: async () => 'com.apple.TextEdit',
    platform: 'darwin',
    ...overrides,
  });
  const run = (name, args, signal = new AbortController().signal, extra = {}) => hands(name, args, { signal, frame: { width: 1280, height: 800 }, ...extra });
  return { performed, run };
}

test('video pixels map to screen points, and keys and scroll are translated', async () => {
  const { performed, run } = testHands();
  await run('click', { x: 100, y: 200 });
  await run('scroll', { x: 0, y: 0, dy: -5 });
  await run('press_key', { key: 'delete' });
  assert.deepEqual(performed, [['click', { x: 200, y: 400 }], ['scroll', { x: 0, y: 0, direction: 'up', amount: 5 }], ['press_key', { key: 'delete' }]]);
  await assert.rejects(run('click', { x: 1280, y: 0 }), /not on any screen/);
});

test('input is refused on password windows and from the stop corner', async () => {
  await assert.rejects(testHands({ getFrontmost: async () => 'com.apple.SecurityAgent' }).run('press_key', { key: 'return' }), /password/);
  await assert.rejects(testHands({ getCursor: () => ({ x: 0, y: 0 }) }).run('click', { x: 5, y: 5 }), { code: 'emergency_stop' });
});

test('with the switch on, Cortex takes no raw input; with it off, it does', async () => {
  const bounds = { x: 0, y: 0, width: 400, height: 400 };
  const blocked = { blockCortex: () => true };
  const focused = testHands({ getFocusedOwnBounds: () => bounds });
  await assert.rejects(focused.run('click', { x: 100, y: 100 }, undefined, blocked), /has blocked/);
  await assert.rejects(focused.run('type_text', { text: 'a' }, undefined, blocked), /has blocked/);
  await focused.run('click', { x: 900, y: 500 }, undefined, blocked); // outside the Cortex window
  await focused.run('click', { x: 100, y: 100 });
  assert.equal(focused.performed.filter(([name]) => name === 'click').length, 2);

  let listed = [{ pid: 7, bounds: { x: 0, y: 0, width: 50, height: 50 } }, { pid: 7, bounds }];
  const performed = [];
  const { run } = testHands({
    ownPid: 7,
    getOwnBounds: () => [bounds],
    perform: async (name) => { if (name !== 'list_windows') performed.push(name); return name === 'list_windows' ? { windows: listed } : {}; },
  });
  // The first entry is the Jarvis HUD: ours, but not a window that is read.
  await assert.rejects(run('click', { x: 20, y: 20 }, undefined, blocked), /has blocked/);
  listed = [{ pid: 9, bounds }, { pid: 7, bounds }];
  await run('click', { x: 20, y: 20 }, undefined, blocked);
  listed = undefined;
  await assert.rejects(run('click', { x: 20, y: 20 }, undefined, blocked), /has blocked/);
  assert.deepEqual(performed, ['click']);
});

test('the Cortex switch is off by default and is kept', () => {
  const storeFile = temporaryFile();
  const make = () => createJarvisLive({ storeFile, api: fakeServer().api, execute: async () => '' });
  assert.equal(make().status().blockCortex, false);
  make().setBlockCortex(true);
  assert.equal(make().status().blockCortex, true);
});

test('cortex_click_block flips the switch and tells the HUD, only with computer control on', async () => {
  for (const autoApprove of [true, false]) {
    const server = fakeServer();
    const events = [];
    const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, execute: async () => '', emit: (event) => events.push(event) });
    await live.enable({ autoApprove });
    await live.startCall();
    const args = { blocked: true };
    live.event(toolCall('t1', 'link_1', 'cortex_click_block', args));
    server.commands.push(command(1, 'cortex_click_block', args));
    await until(() => server.responses.length === 1);
    assert.equal(live.status().blockCortex, autoApprove);
    assert.equal(events.some((event) => event.kind === 'block-cortex' && event.blocked), autoApprove);
    await live.stopCall();
  }
});

test('a covered app is raised, checked again, then clicked', async () => {
  const calls = [];
  let front = 'com.apple.TextEdit';
  const behind = async (tool) => {
    calls.push(tool);
    return tool === 'click' && !calls.includes('bring_to_front') ? { behind: { pid: 7, window_id: 9 } } : {};
  };
  await testHands({ perform: behind, getFrontmost: async () => front }).run('click', { x: 1, y: 1 });
  assert.deepEqual(calls, ['click', 'bring_to_front', 'click']);
  calls.length = 0;
  const raised = testHands({ perform: async (tool) => { if (tool === 'bring_to_front') front = 'com.apple.systempreferences'; return behind(tool); }, getFrontmost: async () => front });
  await assert.rejects(raised.run('click', { x: 1, y: 1 }), /password/);
  assert.deepEqual(calls, ['click', 'bring_to_front']); // nothing is clicked in it
});

test('the driver service sends desktop input and names the window that covers a point', async () => {
  const { createCuaDriverService } = await import('../cua-driver-service.mjs');
  const sent = [];
  const callTool = async (name, args) => {
    sent.push([name, args.scope]);
    if (name === 'list_windows') return { structuredContent: { windows: [{ app_name: 'Notes', title: 'secret', pid: 5, window_id: 6, bounds: { x: 1, y: 2, width: 30, height: 40 }, layer: 0 }, { app_name: 'Dock', bounds: { x: 0, y: 0, width: 30, height: 40 }, layer: 20 }] } };
    return name === 'click'
      ? { isError: true, content: [{ type: 'text', text: 'over Chrome (pid 14, window 37), which is not in front' }], structuredContent: { code: 'background_unavailable' } }
      : {};
  };
  const make = (mutationEnabled) => createCuaDriverService({ mutationEnabled, createTransport: async () => ({ callTool, close: async () => {} }) });
  const ask = (service, tool, args) => service.handleMessage({ type: 'desktop', requestId: 1, key: 'jarvis-live', tool, args });
  assert.deepEqual((await ask(make(true), 'click', { x: 1, y: 2 })).result, { behind: { pid: 14, window_id: 37 } });
  assert.equal((await ask(make(true), 'type_text', { text: 'a' })).ok, true);
  assert.deepEqual(sent.slice(0, 2), [['click', 'desktop'], ['type_text', 'desktop']]);
  assert.deepEqual((await ask(make(true), 'list_windows', {})).result, { windows: [{ app: 'Notes', bounds: { x: 1, y: 2, width: 30, height: 40 }, pid: 5, window_id: 6 }] });
  assert.equal((await ask(make(true), 'kill_app', {})).code, 'action_not_allowed');
  assert.equal((await ask(make(false), 'click', {})).code, 'mutation_disabled');
});

const TWO_SCREENS = [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }, { id: 2, bounds: { x: -1152, y: -719, width: 1152, height: 2048 } }];

test('drag, double and right click, shortcuts and submit reach the driver', async () => {
  const { performed, run } = testHands();
  await run('drag', { x: 10, y: 20, to_x: 100, to_y: 20 });
  await run('click', { x: 1, y: 1, double: true });
  await run('click', { x: 1, y: 1, button: 'right' });
  await run('press_key', { key: 'Command+Shift+T' });
  await run('type_text', { text: 'hi', submit: true });
  assert.deepEqual(performed, [
    ['drag', { from_x: 20, from_y: 40, to_x: 200, to_y: 40, duration_ms: 400, steps: 20 }],
    ['click', { x: 2, y: 2, count: 2 }], ['click', { x: 2, y: 2, button: 'right' }],
    ['hotkey', { keys: ['cmd', 'shift', 't'] }],
    ['type_text', { text: 'hi', literal: true }], ['press_key', { key: 'return' }],
  ]);
  await assert.rejects(run('press_key', { key: 'cmd+ctrl+q' }), /locks the screen/);
  await assert.rejects(run('press_key', { key: 'cmd+volume' }), /Unknown key/);
  assert.equal(performed.length, 6);
  assert.deepEqual(parseKey('cmd+shift+t', 'win32'), { key: 't', modifiers: ['ctrl', 'shift'] });
  assert.throws(() => parseKey('ctrl+alt+delete', 'win32'), /secure system surface/);
});

test('a mouse resting on a screen left of or above the main one is not the stop corner', async () => {
  const { run, performed } = testHands({ getDisplays: () => TWO_SCREENS, getCursor: () => ({ x: -600, y: -300 }) });
  await run('press_key', { key: 'return' });
  assert.equal(performed.length, 1);
});

test('one video shows every display where it sits, and its pixels reach the right one', async () => {
  // The portrait screen left of the main one and above it, as on a desk.
  const layout = videoLayout(TWO_SCREENS);
  assert.deepEqual(layout, { width: 1440, height: 960, screens: [{ x: 540, y: 337, width: 900, height: 506 }, { x: 0, y: 0, width: 540, height: 960 }] });
  assert.equal(videoLayout([TWO_SCREENS[0]]).width, 1280);
  // No layout is large enough for the model to shrink it.
  for (const displays of [TWO_SCREENS, [TWO_SCREENS[1]], [TWO_SCREENS[0], { bounds: { x: 1920, y: 0, width: 1920, height: 1080 } }]]) {
    const { width, height } = videoLayout(displays);
    assert.ok(width <= 1440 && height <= 1440 && width * height <= 1_400_000, `${width}x${height}`);
  }
  const { performed, run } = testHands({ getDisplays: () => TWO_SCREENS });
  const video = { frame: { width: 1440, height: 960 } };
  await run('drag', { x: 990, y: 590, to_x: 270, to_y: 480 }, undefined, video);
  const drag = performed.find(([tool]) => tool === 'drag')[1];
  assert.deepEqual([drag.from_x, drag.from_y, drag.to_x, drag.to_y], [960, 540, -576, 305]);
  await assert.rejects(run('click', { x: 700, y: 100 }, undefined, video), /not on any screen/);
  assert.deepEqual(orderedDisplays({ getPrimaryDisplay: () => TWO_SCREENS[0], getAllDisplays: () => [TWO_SCREENS[1], TWO_SCREENS[0]] }).map((d) => d.id), [1, 2]);
});

test('a window is focused before a click only when the focus is on another screen', async () => {
  const windows = [
    { app: 'Notes', pid: 1, window_id: 11, bounds: { x: 0, y: 0, width: 800, height: 800 } },
    { app: 'Slack', pid: 2, window_id: 22, bounds: { x: -1100, y: 0, width: 800, height: 800 } },
    { app: 'Mail', pid: 3, window_id: 33, bounds: { x: 900, y: 0, width: 800, height: 800 } },
  ];
  const calls = [];
  const { run } = testHands({ getDisplays: () => TWO_SCREENS, perform: async (tool, args) => { calls.push(tool === 'bring_to_front' ? args.window_id : tool); return tool === 'list_windows' ? { windows } : {}; } });
  await run('click', { x: 70, y: 560 }, undefined, { frame: { width: 1440, height: 960 } });
  assert.deepEqual(calls, ['list_windows', 22, 'click']);
  calls.length = 0;
  await run('click', { x: 770, y: 420 }, undefined, { frame: { width: 1440, height: 960 } }); // the main screen, where the focus is on the focused screen: left as it is
  assert.deepEqual(calls, ['list_windows', 'click']);
});

test('apps are matched the way people name them', () => {
  const apps = ['Google Chrome', 'Calculator', 'Visual Studio Code', 'Terminal', 'System Settings', 'Code Composer'].map((name) => ({ name }));
  const found = (query) => matchApp(query, apps)?.name;
  assert.equal(found('chrome'), 'Google Chrome');
  assert.equal(found('calculator app'), 'Calculator');
  assert.equal(found('vs code'), 'Visual Studio Code');
  assert.equal(found('term'), 'Terminal');
  assert.equal(found('photoshop'), undefined);
  assert.equal(found('../../evil'), undefined);
  const listed = listApps({ folders: ['/A'], extra: [], readdir: (dir) => (dir === '/A'
    ? [{ name: 'One.app', isDirectory: () => true }, { name: 'Utilities', isDirectory: () => true }]
    : [{ name: 'Two.app', isDirectory: () => true }, { name: 'deeper', isDirectory: () => true }]) });
  assert.deepEqual(listed.map((app) => app.name), ['One', 'Two']);
});

test('Windows Start apps are parsed without interpolating an app name into PowerShell', async () => {
  const calls = [];
  const apps = await listWindowsApps({ execute: async (file, args) => {
    calls.push([file, args]);
    return { stdout: JSON.stringify([{ Name: 'Notepad', AppID: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' }]) };
  } });
  assert.deepEqual(apps, [{ name: 'Notepad', id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].some((arg) => /Notepad/.test(arg)), false);
});

test('Windows app launch resolves on shell handoff instead of Explorer exit code', async () => {
  const child = new EventEmitter();
  child.unref = () => { child.unrefCalled = true; };
  const launched = launchWindowsApp('Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', {
    spawnProcess(file, args, options) {
      assert.equal(file, 'explorer.exe');
      assert.deepEqual(args, ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App']);
      assert.deepEqual(options, { detached: true, windowsHide: true, stdio: 'ignore' });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
  });
  await launched;
  assert.equal(child.unrefCalled, true);
  // The shell process is allowed to exit non-zero after Windows accepted the URI.
  child.emit('exit', 1);
});

test('open_app launches by name, waits for it, says which screen it is on and refuses protected apps', async () => {
  let front = 'com.apple.TextEdit';
  const launched = [];
  const apps = {
    listApps: () => [{ name: 'Calculator', path: '/c' }, { name: 'System Settings', path: '/s' }],
    matchApp,
    bundleIdOf: async (path) => (path === '/s' ? 'com.apple.systempreferences' : 'com.apple.calculator'),
    launchApp: async (path) => { launched.push(path); front = 'com.apple.calculator'; },
  };
  const { run } = testHands({ apps, platform: 'darwin', getDisplays: () => TWO_SCREENS, getFrontmost: async () => front,
    perform: async () => ({ windows: [{ app: 'Calculator', bounds: { x: -900, y: 0, width: 300, height: 400 } }] }) });
  const answer = await run('open_app', { name: 'calculator' });
  assert.match(answer, /open and in front, on screen 2 \(left of the main screen, portrait\)/);
  assert.deepEqual(launched, ['/c']);
  await assert.rejects(run('open_app', { name: 'system settings' }), /Refused/);
  assert.equal(launched.length, 1);
});

test('open_app launches and focuses a Windows Start app and refuses Windows settings', async () => {
  const launched = [];
  let listed = 0;
  const apps = {
    listWindowsApps: async () => [
      { name: 'Notepad', id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' },
      { name: 'Settings', id: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel' },
    ],
    matchApp,
    isProtectedWindowsApp: (app) => /settings|controlpanel/i.test(`${app.name} ${app.id}`),
    matchesWindowsWindow: (app, window) => app.name === 'Notepad' && window.app === 'Notepad.exe',
    launchWindowsApp: async (id) => launched.push(id),
  };
  const calls = [];
  const window = { app: 'Notepad.exe', pid: 8, window_id: 9, bounds: { x: 10, y: 10, width: 400, height: 300 } };
  const { run } = testHands({
    apps, platform: 'win32',
    perform: async (tool, args) => {
      calls.push([tool, args]);
      if (tool === 'list_windows') return { windows: listed++ ? [window] : [] };
      return {};
    },
  });
  assert.match(await run('open_app', { name: 'notepad' }), /open and in front/);
  assert.deepEqual(launched, ['Microsoft.WindowsNotepad_8wekyb3d8bbwe!App']);
  assert.ok(calls.some(([tool, args]) => tool === 'bring_to_front' && args.window_id === 9));
  await assert.rejects(run('open_app', { name: 'settings' }), /Refused/);
});

test('stopping interrupts a long text', async () => {
  const abort = new AbortController();
  const typed = [];
  const { run } = testHands({ perform: async (_name, args) => { typed.push(args.text); abort.abort(new Error('stopped')); } });
  await assert.rejects(run('type_text', { text: 'x'.repeat(100) }, abort.signal), /stopped/);
  assert.equal(typed.join('').length, 16);
});

test('wait holds the next action until the time is up, also vision only', async () => {
  const server = fakeServer();
  const events = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, execute: async () => { throw new Error('no input'); }, emit: (e) => events.push(e.kind) });
  await live.enable();
  await live.startCall();
  const started = Date.now();
  live.event(toolCall('w', 'link_1', 'wait', { seconds: 0 })); // clamped up to one second
  server.commands.push(command(1, 'wait', { seconds: 0 }));
  await until(() => server.responses.length === 1);
  assert.ok(Date.now() - started >= 950);
  assert.equal(server.responses[0].resp_json.result.content[0].text, 'Waited 1 seconds.');
  await live.stopCall();
});

test('stop_control leaves the call up but runs nothing more', async () => {
  const server = fakeServer();
  const executed = [];
  const events = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, execute: async (name) => { executed.push(name); return 'ok'; }, emit: (e) => events.push(e.kind) });
  await live.enable({ autoApprove: true });
  await live.startCall();
  live.event(toolCall('s', 'link_1', 'stop_control', {}));
  server.commands.push(command(1, 'stop_control', {}));
  await until(() => server.responses.length === 1);
  live.event(toolCall('c', 'link_1', 'click', { x: 1, y: 1 }));
  server.commands.push(command(2, 'click', { x: 1, y: 1 }));
  await until(() => server.responses.length === 2);
  assert.equal(server.responses[1].resp_json.result.isError, true);
  assert.deepEqual([executed, events, live.status().inCall], [[], ['control-stopped'], true]);
  await live.stopCall();
});

test('a ChatGPT account is required: no login and API-key logins are named', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-auth-'));
  const file = path.join(dir, 'auth.json');
  const state = () => accountState(() => readCodexAuth(file));
  assert.deepEqual(state(), { signedIn: false, reason: 'notSignedIn' });
  fs.writeFileSync(file, JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'k', tokens: null }));
  assert.deepEqual(state(), { signedIn: false, reason: 'apiKey' });
  fs.writeFileSync(file, JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 't', account_id: 'a' } }));
  assert.deepEqual(state(), { signedIn: true });
});

test('the call transcript and conversation ids are read from events', () => {
  const said = [];
  const seen = [];
  const read = createEventReader({ onToolCall() {}, onApproval() {}, onPayload: (p) => seen.push(p.type), onMessage: (m) => said.push(m) });
  const wrap = (payload) => JSON.stringify({ data: JSON.stringify({ payload }) });
  read(wrap({ type: 'conversation_update', conversation_id: 'c1', parent_message_id: 'm9' }));
  read(delta({ message: { id: 'u1', author: { role: 'user' }, content: { parts: [{ content_type: 'audio_transcription', text: ' Hello' }] } } }, { o: 'add', p: '' }));
  read(delta([{ p: '/message/content/parts/0/text', o: 'append', v: ' there' }]));
  read(delta({ message: { id: 't1', author: { role: 'assistant' }, recipient: 'api_tool.call_tool', content: { parts: ['{"path":'] } } }, { o: 'add', p: '' }));
  assert.deepEqual(seen, ['conversation_update']);
  assert.deepEqual(said, [{ id: 'u1', role: 'user', text: 'Hello' }, { id: 'u1', role: 'user', text: 'Hello there' }]);
  assert.equal(sessionConfig('en-US', { id: 'c1', head: 'm9' }).parent_message_id, 'm9');
  assert.equal(sessionConfig('en-US', { id: 'c1' }).conversation_id, undefined); // an id without a head would end the call
});

test('typed text continues the shared conversation, and is refused during a call', async () => {
  const server = fakeServer();
  const sent = [];
  const androidHeaders = [];
  const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200 });
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith('/backend-api/sentinel/chat-requirements')) {
      androidHeaders.push(options.headers);
      return new Response(JSON.stringify({ token: 'sentinel-test-token' }), { status: 200 });
    }
    if (url.endsWith('/backend-api/f/conversation')) {
      const body = JSON.parse(options.body);
      sent.push(body);
      androidHeaders.push(options.headers);
      // Keep the third turn open long enough to prove its tunnel poller answers a tool request.
      if (sent.length === 3) await new Promise((resolve) => setTimeout(resolve, 50));
      const reply = { id: `a${sent.length}`, author: { role: 'assistant' }, content: { parts: [`reply ${sent.length}`] }, status: 'finished_successfully' };
      if (sent.length === 1) return sse([
        { type: 'resume_conversation_token', conversation_id: 'c1' },
        { p: '', o: 'add', v: { message: { ...reply, content: { parts: ['rep'] } } } },
        { o: 'patch', v: [{ p: '/message/content/parts/0', o: 'append', v: 'ly 1' }] },
        { type: 'message_stream_complete', conversation_id: 'c1' },
      ]);
      return sse([{ type: 'resume_conversation_token', conversation_id: 'c1' }, { message: { ...reply, status: 'in_progress', content: { parts: ['rep'] } } }, { message: reply }]);
    }
    if (url.includes('backend-api/conversation/c1')) {
      const mapping = {
        u0: { parent: null, message: { author: { role: 'user' }, content: { content_type: 'multimodal_text', parts: [{ asset: 1 }, { content_type: 'audio_transcription', text: 'spoken' }] } } },
        a1: { parent: 'u0', message: { author: { role: 'assistant' }, content: { parts: ['reply 1'] } } },
        s1: { parent: 'a1', message: { author: { role: 'system' }, content: { parts: ['hidden'] } } },
      };
      return new Response(JSON.stringify({ current_node: 's1', title: 'Shared chat', mapping }), { status: 200 });
    }
    return server.fetch(url, options);
  };
  const api = createApi({
    readAuth: () => ({ token: 't', accountId: 'a1' }),
    readDevice: () => '00000000-0000-4000-8000-000000000001',
    fetchImpl,
  });
  const events = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api, gate: createCallGate({ waitMs: 50 }), execute: async () => 'done', emit: (e) => events.push(e) });
  assert.equal(live.status().account.signedIn, true);
  assert.deepEqual(await live.sendText('first'), { id: 'a1', text: 'reply 1' });
  assert.equal(sent[0].conversation_id, undefined);
  assert.equal(sent[0].parent_message_id, undefined);
  assert.equal(sent[0].model, 'gpt-5-5-instant');
  assert.equal(sent[0].supports_buffering, false);
  assert.equal(sent[0].force_use_sse, true);
  assert.equal(sent[0].messages[0].status, 'finished_successfully');
  assert.ok(androidHeaders.every((headers) => headers['OAI-Client-Type'] === 'android'));
  assert.ok(androidHeaders.some((headers) => headers['X-Sentinel-Payload'] === JSON.stringify({ token: 'sentinel-test-token' })));
  assert.deepEqual(events.map((e) => e.text), ['rep', 'reply 1']);
  await live.sendText('second');
  assert.equal(sent[1].conversation_id, 'c1');
  assert.equal(sent[1].parent_message_id, 's1'); // the head the server reports, not a guess
  await live.enable();
  server.commands.push(command(90, 'click', { x: 10, y: 10 }));
  await live.sendText('third');
  await until(() => server.responses.some((response) => response.request_id === 'r90'));
  assert.equal(server.responses.find((response) => response.request_id === 'r90').resp_json.result.isError, true);
  // What closing the HUD opens in the chat view; hidden messages are left out.
  assert.deepEqual(await live.conversation(), { id: 'c1', title: 'Shared chat', messages: [{ role: 'user', text: 'spoken' }, { role: 'assistant', text: 'reply 1' }], actions: [] });
  await assert.rejects(live.sendText('  '), /Type a message/);
  await live.startCall();
  await assert.rejects(live.sendText('during'), /End the call/);
  await live.stopCall();
  await live.disable();
});

test('the transcript is what was said since the HUD opened', () => {
  const said = (role, text, parent) => ({ parent, message: { author: { role }, content: { parts: [text] } } });
  const data = { current_node: 'a2', mapping: { u1: said('user', 'earlier', null), a1: said('assistant', 'old', 'u1'), u2: said('user', 'new', 'a1'), a2: said('assistant', 'answer', 'u2') } };
  assert.deepEqual(messagesSince(data, 'a1'), [{ role: 'user', text: 'new' }, { role: 'assistant', text: 'answer' }]);
  assert.equal(messagesSince(data, null).length, 4);
});

test('the action log says what was done and never copies typed text', () => {
  const log = createActionLog(() => new Date(2026, 0, 1, 14, 2, 11));
  log.add('open_app', { name: 'Google Chrome' });
  log.add('type_text', { text: 'secret words', submit: true });
  log.add('click', { x: 4, y: 5, double: true }, new Error('no permission'));
  assert.deepEqual(log.list(), [
    '14:02:11 open_app "Google Chrome" - ok',
    '14:02:11 type_text 12 characters, then return - ok',
    '14:02:11 double click at 4,5 - failed: no permission',
  ]);
  log.clear();
  assert.deepEqual(log.list(), []);
});

test('close_hud asks the window to close, even vision only', async () => {
  const server = fakeServer();
  const events = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, closeDelayMs: 5, execute: async () => { throw new Error('no input'); }, emit: (event) => events.push(event.kind) });
  await live.enable({ autoApprove: false });
  await live.startCall();
  live.event(toolCall('c', 'link_1', 'close_hud', {}));
  server.commands.push(command(1, 'close_hud', {}));
  await until(() => events.includes('close-requested'));
  assert.equal(server.responses[0].resp_json.result.isError, false);
  await live.stopCall();
});

test('ChatGPT hanging up closes the HUD', async () => {
  const server = fakeServer();
  const events = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, closeDelayMs: 5, emit: (event) => events.push(event.kind) });
  await live.enable({ autoApprove: false });
  await live.startCall();
  live.event(JSON.stringify({ type: 'data_message', data: JSON.stringify({ payload: { type: 'tool_update', update_type: 'hangup' } }) }));
  await until(() => events.includes('close-requested'));
  await live.stopCall();
});

test('closing a HUD that started no session opens no conversation', async () => {
  const server = fakeServer();
  const storeFile = temporaryFile();
  createStore(storeFile).update({ accountId: server.account, conversation: { id: 'conv_1', parent: 'msg_1' } });
  const live = createJarvisLive({ storeFile, api: server.api });
  assert.equal(await live.conversation(), null);
  await live.enable({ autoApprove: false });
  assert.equal(await live.conversation(), null);
  await live.startCall();
  await live.stopCall();
  assert.equal((await live.conversation()).id, 'conv_1');
  assert.equal(await live.conversation(), null); // that HUD is closed now
});

test('vision only runs no tool, even when ChatGPT sends one without asking', async () => {
  const server = fakeServer();
  const executed = [];
  const events = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, execute: async (name) => { executed.push(name); return 'ok'; }, emit: (e) => events.push(e.kind) });
  await live.enable({ autoApprove: false });
  await live.startCall();
  live.event(toolCall('v', 'link_1', 'open_app', { name: 'Calculator' }));
  server.commands.push(command(1, 'open_app', { name: 'Calculator' }));
  await until(() => server.responses.length === 1);
  assert.equal(server.responses[0].resp_json.result.isError, true);
  assert.deepEqual([executed, events], [[], ['approval-needed']]);
  await live.stopCall();
});

test('vision only still moves Cortex\'s own windows, and open_app "Cortex" shows it', async () => {
  const server = fakeServer();
  const moved = [];
  const live = createJarvisLive({ storeFile: temporaryFile(), api: server.api, execute: async () => { throw new Error('no input'); }, ownWindows: async (name) => { moved.push(name); return 'ok'; } });
  await live.enable({ autoApprove: false });
  await live.startCall();
  for (const [id, name, args] of [[1, 'hide_hud', {}], [2, 'open_app', { name: 'Cortex' }]]) {
    live.event(toolCall(`w${id}`, 'link_1', name, args));
    server.commands.push(command(id, name, args));
    await until(() => server.responses.length === id);
    assert.equal(server.responses[id - 1].resp_json.result.isError, false);
  }
  assert.deepEqual(moved, ['hide_hud', 'show_cortex']);
  await live.stopCall();
});

test('switch_to_turbo hands over and ends the call, only with computer control on', async () => {
  for (const autoApprove of [false, true]) {
    const server = fakeServer();
    const events = [];
    const asked = [];
    const live = createJarvisLive({
      storeFile: temporaryFile(), api: server.api, closeDelayMs: 5, emit: (event) => events.push(event.kind),
      ownWindows: async (name) => { asked.push(name); return ''; },
    });
    await live.enable({ autoApprove });
    await live.startCall();
    live.event(toolCall('t', 'link_1', 'switch_to_turbo', {}));
    server.commands.push(command(1, 'switch_to_turbo', {}));
    await until(() => server.responses.length === 1);
    assert.equal(server.responses[0].resp_json.result.isError, !autoApprove);
    if (autoApprove) await until(() => events.includes('close-requested'));
    assert.deepEqual(asked, autoApprove ? ['switch_to_turbo'] : []);
    await live.stopCall();
  }
});

test('switch_to_normal hands over to the chat voice on any plan', async () => {
  const { createOwnWindows } = require('./own-windows');
  const done = [];
  await createOwnWindows({
    hud: () => ({ requestJarvisNormal: () => { done.push('normal'); return true; } }),
    showCortex: async () => { done.push('cortex'); },
  })('switch_to_normal', {});
  assert.deepEqual(done, ['cortex', 'normal']);
});

test('switch_to_turbo keeps the call when Turbo cannot be used', async () => {
  const { createOwnWindows } = require('./own-windows');
  const done = [];
  const make = (access) => createOwnWindows({
    hud: () => ({ requestJarvisTurbo: () => { done.push('turbo'); return true; } }),
    showCortex: async () => { done.push('cortex'); },
    turboAccess: async () => access,
  });
  await assert.rejects(make({ eligible: false, plan: 'plus' })('switch_to_turbo', {}), /plus ChatGPT plan/);
  await assert.rejects(make(null)('switch_to_turbo', {}), /not available right now/);
  assert.deepEqual(done, []);
  await make({ eligible: true, plan: 'pro' })('switch_to_turbo', {});
  assert.deepEqual(done, ['cortex', 'turbo']);
});

test('vision only reads the screen but clicks nothing; with control, clicks are logged by name', async () => {
  for (const autoApprove of [false, true]) {
    const server = fakeServer();
    const ran = [];
    const live = createJarvisLive({
      storeFile: temporaryFile(), api: server.api, execute: async () => { throw new Error('no OS input'); },
      appUi: async (name) => { ran.push(name); return { text: `${name} ok`, note: 'button "Send"' }; },
    });
    await live.enable({ autoApprove });
    await live.startCall();
    for (const [id, name, args] of [[1, 'read_ui', { where: 'cortex' }], [2, 'ui_click', { where: 'cortex', ref: 1 }]]) {
      live.event(toolCall(`u${id}`, 'link_1', name, args));
      server.commands.push(command(id, name, args));
      await until(() => server.responses.length === id);
    }
    assert.deepEqual(ran, autoApprove ? ['read_ui', 'ui_click'] : ['read_ui']);
    assert.equal(server.responses[1].resp_json.result.isError, !autoApprove);
    await live.stopCall();
  }
});

test('after a failed action Jarvis Live is not left until the user speaks again', async () => {
  const server = fakeServer();
  const moved = [];
  const events = [];
  const live = createJarvisLive({
    storeFile: temporaryFile(), api: server.api, closeDelayMs: 5,
    execute: async () => { throw new Error('navigation failed'); },
    ownWindows: async (name) => { moved.push(name); return ''; }, emit: (event) => events.push(event.kind),
  });
  await live.enable({ autoApprove: true });
  await live.startCall();
  const call = async (id, name, args) => {
    live.event(toolCall(`t${id}`, 'link_1', name, args));
    server.commands.push(command(id, name, args));
    await until(() => server.responses.length === id);
    return server.responses[id - 1].resp_json.result;
  };
  await call(1, 'press_key', { key: 'return' });
  for (const [id, name] of [[2, 'switch_to_normal'], [3, 'close_hud']]) {
    const result = await call(id, name, {});
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /user has not asked/);
  }
  live.event(JSON.stringify({ type: 'data_message', data: JSON.stringify({ payload: { type: 'tool_update', update_type: 'hangup' } }) }));
  assert.deepEqual([moved, events.includes('close-requested')], [[], false]);
  live.event(JSON.stringify({ type: 'data_message', data: JSON.stringify({ payload: { type: 'chat_message_delta', delta: { o: 'add', p: '', v: { message: { id: 'u1', author: { role: 'user' }, content: { parts: ['switch to normal Jarvis'] } } } } } }) }));
  assert.equal((await call(4, 'switch_to_normal', {})).isError, false);
  assert.deepEqual(moved, ['switch_to_normal']);
  await live.stopCall();
});
