'use strict';

// Socket-level trace of WhatsApp traffic, in its own file: when each message,
// receipt and server ack was received or sent. Three layers, so one WhatsApp
// Web change cannot blind the log:
//   frame  - raw WebSocket frames, both ways (encrypted: time and size only);
//   stanza - protocol nodes we send. Our receipt/ack for an incoming message
//            carries that message's ID. WhatsApp Web keeps a private reference
//            to its decoder, so incoming nodes cannot be wrapped;
//   store  - WhatsApp Web adding a message (in or out), or a sent message's ack.
// Never records message content, phone numbers or media keys.

const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { messageKey } = require('./message-trace');

const MAX_BYTES = 5 * 1024 * 1024;
const TAGS = new Set(['message', 'receipt', 'ack']);
const text = (value) => (typeof value === 'string' && /^[\w:-]{1,40}$/.test(value) ? value : undefined);

// Stable within a log, so one chat or sender can be followed without naming it.
function address(value) {
  if (typeof value !== 'string' || !value.includes('@')) return undefined;
  const domain = value.slice(value.lastIndexOf('@') + 1);
  return createHash('sha256').update(value).digest('hex').slice(0, 12) + '@' + domain.slice(0, 20);
}

function describeStanza({ direction, at, tag, attrs = {}, children = [] }) {
  if (!TAGS.has(tag)) return null;
  const media = children.find((child) => child.tag === 'enc');
  return {
    ts: new Date(at).toISOString(),
    layer: 'stanza',
    dir: direction === 'out' ? 'out' : 'in',
    tag,
    messageKey: attrs.id ? messageKey(attrs.id) : null,
    chat: address(direction === 'out' ? attrs.to : attrs.from),
    participant: address(attrs.participant),
    type: text(attrs.type),
    class: text(attrs.class),
    edit: text(attrs.edit),
    offline: text(attrs.offline),
    retry: text(children.find((child) => child.tag === 'retry')?.attrs.count),
    waTimestamp: /^\d{1,12}$/.test(attrs.t) ? Number(attrs.t) : undefined,
    mediaType: text(media?.attrs.mediatype),
    children: children.map((child) => text(child.tag)).filter(Boolean),
  };
}

function createSocketLog({ file, onError = () => {} }) {
  let failed = false;
  function write(entry) {
    try {
      try {
        if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.1');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
    } catch (error) {
      if (!failed) onError(error);
      failed = true;
    }
  }
  return { write };
}

function describeStore({ at, event, id, chat, participant, fromMe, type, t, ack, isNew }) {
  return {
    ts: new Date(at).toISOString(),
    layer: 'store',
    dir: fromMe ? 'out' : 'in',
    event: event === 'ack' ? 'ack' : 'add',
    messageKey: id ? messageKey(id) : null,
    chat: address(chat),
    participant: address(participant),
    type: text(type),
    waTimestamp: Number.isSafeInteger(t) ? t : undefined,
    ack: Number.isInteger(ack) ? ack : undefined,
    isNew: typeof isNew === 'boolean' ? isNew : undefined,
  };
}

// Runs inside WhatsApp Web and reports which layers are wrapped. The wrappers
// must never change or delay what WhatsApp sees.
function installInPage() {
  const state = window.__cortexSocketHook || (window.__cortexSocketHook = { stanza: false, store: false });
  if (typeof window.require !== 'function' || typeof window.cortexSocketTrace !== 'function') return state;
  const load = (name) => {
    try {
      return window.require(name);
    } catch {
      return null;
    }
  };
  const send = (entry) => {
    try {
      window.cortexSocketTrace({ at: Date.now(), ...entry }).catch(() => {});
    } catch {
      // Diagnostics only.
    }
  };
  const plain = (attrs) => {
    const out = {};
    for (const key of ['id', 'from', 'to', 'participant', 'type', 'class', 'edit', 'offline', 't', 'count', 'mediatype']) {
      if (attrs?.[key] != null) out[key] = String(attrs[key]);
    }
    return out;
  };
  const wap = state.stanza ? null : load('WAWap');
  if (typeof wap?.encodeStanza === 'function') {
    const { encodeStanza } = wap;
    wap.encodeStanza = function (node, ...rest) {
      try {
        if (['message', 'receipt', 'ack'].includes(node?.tag)) {
          const children = Array.isArray(node.content) ? node.content : [];
          send({
            layer: 'stanza',
            direction: 'out',
            tag: node.tag,
            attrs: plain(node.attrs),
            children: children.slice(0, 12).map((child) => ({ tag: child?.tag, attrs: plain(child?.attrs) })),
          });
        }
      } catch {
        // Diagnostics only.
      }
      return encodeStanza.call(this, node, ...rest);
    };
    state.stanza = true;
  }
  const messages = state.store ? null : load('WAWebCollections')?.Msg;
  if (typeof messages?.on === 'function') {
    const report = (event, msg) => {
      try {
        send({
          layer: 'store',
          event,
          id: msg.id?.id,
          chat: msg.id?.remote && String(msg.id.remote),
          participant: msg.id?.participant && String(msg.id.participant),
          fromMe: msg.id?.fromMe === true,
          type: msg.type,
          t: msg.t,
          ack: msg.ack,
          isNew: msg.isNewMsg,
        });
      } catch {
        // Diagnostics only.
      }
    };
    // Only live arrivals: opening a chat also 'adds' its whole history.
    messages.on('add', (msg) => {
      if (msg?.isNewMsg) report('add', msg);
    });
    messages.on('change:ack', (msg) => {
      if (msg?.id?.fromMe) report('ack', msg);
    });
    state.store = true;
  }
  return state;
}

// A page reload drops the wrappers, and `ready` can come after the first
// offline messages, so keep (re)installing on a short timer.
function attachSocketLog(client, { file, intervalMs = 1000, onError }) {
  const log = createSocketLog({ file, onError });
  const prepared = new WeakSet();
  let last = '',
    busy = false;
  const note = (event, data) => log.write({ ts: new Date().toISOString(), event, ...data });

  async function prepare(page) {
    await page.exposeFunction('cortexSocketTrace', (raw) => {
      if (raw?.layer === 'store') return log.write(describeStore(raw));
      const entry = describeStanza(raw || {});
      if (entry) log.write(entry);
    });
    prepared.add(page);
    try {
      const session = await page.createCDPSession();
      const frame = (dir) => ({ response }) => {
        const data = String(response?.payloadData || '');
        const bytes = response?.opcode === 1 ? Buffer.byteLength(data) : Buffer.from(data, 'base64').length;
        log.write({ ts: new Date().toISOString(), layer: 'frame', dir, bytes });
      };
      session.on('Network.webSocketFrameReceived', frame('in'));
      session.on('Network.webSocketFrameSent', frame('out'));
      session.on('Network.webSocketCreated', () => note('socket_opened'));
      session.on('Network.webSocketClosed', () => note('socket_closed'));
      await session.send('Network.enable');
    } catch (error) {
      note('socket_frames_unavailable', { error: String(error.message).slice(0, 200) });
    }
  }

  const timer = setInterval(async () => {
    const page = client.pupPage;
    if (!page || busy) return;
    busy = true;
    try {
      if (!prepared.has(page)) await prepare(page);
      const hooks = await page.evaluate(installInPage);
      const now = JSON.stringify(hooks);
      if (now !== last) {
        last = now;
        note('socket_hooks', hooks);
      }
    } catch {
      // The page is navigating or closed; try again on the next tick.
    } finally {
      busy = false;
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

module.exports = { attachSocketLog, createSocketLog, describeStanza, describeStore, installInPage };
