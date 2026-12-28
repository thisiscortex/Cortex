'use strict';

/**
 * A photo sent without tagging the bot is dropped. Quoting it and tagging the
 * bot brings it back, so the turn also reads the quoted message's attachment.
 * Which message produced which receipt file is remembered, so quoting a bill
 * that is already saved never stores or books it twice.
 */

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { messageId } = require('../shared/message-trace');
const { downloadMessageMedia } = require('../shared/media-download');

const mapPath = (company) => path.join(company.workdir, '.receipt-messages.json');

function readMap(company) {
  try {
    return JSON.parse(fs.readFileSync(mapPath(company), 'utf8'));
  } catch {
    return {};
  }
}

function rememberReceiptMessage(company, message, relativePath) {
  const id = messageId(message);
  if (!id) return;
  const entries = Object.entries({ ...readMap(company), [id]: path.basename(relativePath) }).slice(-500);
  fs.writeFileSync(mapPath(company), JSON.stringify(Object.fromEntries(entries)));
}

const contentHash = (buffer) => createHash('sha256').update(buffer).digest('hex').slice(0, 16);

const savedPaths = (company) => [company.receiptsRecordedDir, company.receiptsInboxDir].flatMap((dir) => {
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
});

// By message first; receipts saved before that was remembered match by content.
async function findSavedReceipt(company, quoted) {
  const files = savedPaths(company);
  const name = readMap(company)[messageId(quoted)];
  let found = name && files.find((file) => path.basename(file) === name);
  if (!found) {
    try {
      const media = await downloadMessageMedia(quoted);
      if (media?.data) {
        const hash = contentHash(Buffer.from(media.data, 'base64'));
        found = files.find((file) => contentHash(fs.readFileSync(file)) === hash);
      }
    } catch { /* the download below reports it */ }
  }
  return found ? path.relative(company.workdir, found).split(path.sep).join('/') : null;
}

// The quoted photo or PDF, or null when there is none to read.
async function quotedAttachment(message) {
  if (message.hasMedia === true || !message.hasQuotedMsg) return null;
  try {
    const quoted = await message.getQuotedMessage();
    return quoted?.hasMedia && !quoted.fromMe && ['image', 'document'].includes(quoted.type) ? quoted : null;
  } catch {
    return null;
  }
}

module.exports = { findSavedReceipt, quotedAttachment, rememberReceiptMessage };
