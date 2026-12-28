'use strict';

const { randomUUID } = require('node:crypto');

// Never persist a serialized address (it includes the chat and sometimes a
// participant). Keep only the stanza component, using the same key as claims.
function stanza(value) {
  if (typeof value !== 'string') return null;
  const id = value
    .trim()
    .replace(/^(?:true|false)_[^_]+_/, '')
    .replace(/_[^_]+@(?:c\.us|lid|s\.whatsapp\.net)$/, '')
    .trim();
  return id && !id.includes('@') ? id : null;
}

function messageId(message) {
  for (const id of [message.id, message._data?.id]) {
    const direct = typeof id?.id === 'string' && id.id.trim();
    if (direct) return direct;
    const parsed = stanza(id) || stanza(id?._serialized) || stanza(id?.$1);
    if (parsed) return parsed;
  }
  return null;
}

function messageKey(id) {
  return id ? 'mid-' + Buffer.from(id).toString('hex') : null;
}

// A phone sends an HD photo or video as two messages: the standard one, then a
// hidden HD child naming it. Both are one delivery. An album item also names a
// parent, but it is its own picture, so only the dual-upload kinds count.
const association = (message) => {
  const type = message._data?.associationType;
  return typeof type === 'string' && /^[A-Z0-9_]{1,40}$/.test(type) ? type : undefined;
};

function dualUploadParent(message) {
  if (!association(message)?.endsWith('_DUAL_UPLOAD')) return null;
  return messageId({ id: message._data.parentMsgKey ?? message._data.parentMsgId });
}

const number = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
const related = (id) => messageKey(stanza(messageId({ id })));

// Allowlist only. In particular never serialize rawData, media keys, captions,
// filenames, URLs, quoted bodies or phone numbers into the diagnostic event.
function captureDelivery(message) {
  const raw = message._data || {};
  const id = message.id;
  return {
    deliveryId: randomUUID(),
    workerPid: process.pid,
    receivedAt: Date.now(),
    waTimestamp: number(message.timestamp) ?? number(raw.t),
    idKey: related(id?.id ?? (typeof id === 'string' ? id : undefined)),
    serializedKey: related(id?._serialized),
    alternateKey: related(id?.$1),
    rawKey: related(raw.id),
    parentKey: related(raw.parentMsgId ?? raw.parentMsgKey ?? raw.messageAssociation?.parentMessageKey),
    quotedKey: related(raw.quotedStanzaID),
    association: association(message),
    hasMedia: message.hasMedia === true,
    mediaBytes: number(raw.size),
    width: number(raw.width),
    height: number(raw.height),
    hd: [raw.isHd, raw.isHD, raw.isMediaHD].find((v) => typeof v === 'boolean'),
    history: typeof raw.isMdHistoryMsg === 'boolean' ? raw.isMdHistoryMsg : undefined,
  };
}

// WhatsApp may omit width and height. Inspect only the JPEG frame header.
// Diagnostic data must never decide whether to process the receipt.
function jpegDimensions(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return {};
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i++] === 0xff) {
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
    const size = bytes.readUInt16BE(i);
    if (size < 2 || i + size > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && size >= 8)
      return { width: bytes.readUInt16BE(i + 5), height: bytes.readUInt16BE(i + 3) };
    i += size;
  }
  return {};
}

module.exports = { captureDelivery, dualUploadParent, jpegDimensions, messageId, messageKey };
