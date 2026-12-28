'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSocketLog, describeStanza, describeStore, installInPage } = require('./socket-log');
const { messageKey } = require('./message-trace');

test('entries share the event log key and never carry addresses or content', () => {
  const stanza = describeStanza({
    direction: 'out', at: 1798200000000, tag: 'receipt',
    attrs: { id: 'ABC', to: '120363000@g.us', participant: '4179000000@c.us', type: 'retry', body: 'PRIVATE' },
    children: [{ tag: 'retry', attrs: { count: '2' } }],
  });
  const store = describeStore({ at: 1798200000000, event: 'add', id: 'ABC', chat: '120363000@g.us', fromMe: false, type: 'image', t: 1798200000 });
  assert.equal(stanza.messageKey, messageKey('ABC'));
  assert.equal(store.messageKey, stanza.messageKey);
  assert.equal(store.chat, stanza.chat);
  assert.equal(stanza.retry, '2');
  assert.equal(store.dir, 'in');
  assert.doesNotMatch(JSON.stringify([stanza, store]), /PRIVATE|4179000000|120363000/);
  assert.equal(describeStanza({ tag: 'iq', at: 0 }), null);
});

test('the page hook passes stanzas through unchanged and reports sends and live arrivals', (t) => {
  const sent = [];
  const listeners = {};
  const modules = {
    WAWap: { encodeStanza: (node) => 'encoded:' + node.tag },
    WAWebCollections: { Msg: { on: (name, fn) => { listeners[name] = fn; } } },
  };
  global.window = { require: (name) => modules[name], cortexSocketTrace: async (entry) => { sent.push(entry); } };
  t.after(() => { delete global.window; });
  assert.deepEqual(installInPage(), { stanza: true, store: true });
  const wrapped = modules.WAWap.encodeStanza;
  installInPage();
  assert.equal(modules.WAWap.encodeStanza, wrapped, 'a second tick never wraps twice');
  assert.equal(wrapped({ tag: 'message', attrs: { id: 'ABC' } }), 'encoded:message');
  assert.equal(wrapped({ tag: 'iq', attrs: {} }), 'encoded:iq');
  listeners.add({ id: { id: 'old' }, isNewMsg: false });
  listeners.add({ id: { id: 'new', fromMe: false }, isNewMsg: true });
  assert.deepEqual(sent.map((e) => [e.layer, e.id || e.attrs.id]), [['stanza', 'ABC'], ['store', 'new']]);
});

test('the file rotates once instead of growing without bound', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'socket-log-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bot.socket.log');
  fs.writeFileSync(file, Buffer.alloc(5 * 1024 * 1024 + 1));
  createSocketLog({ file }).write({ ok: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":true}\n');
  assert.ok(fs.existsSync(file + '.1'));
});
