'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createMessageBatcher } = require('./reply-guard');

const { captureDelivery, dualUploadParent, messageId, messageKey } = require('./message-trace');

const DAY = 86400000;
const RETENTION = 30 * DAY;

// An abandoned preflight is safe to take over. An incomplete marker or one
// with any subsequent stage is deliberately treated as an uncertain outcome.
function abandoned(file) {
  let contents;
  try {
    if (!fs.lstatSync(file).isFile()) return false;
    contents = fs.readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  const match = /^preparing ([1-9]\d*)\n$/.exec(contents);
  if (!match) return false;
  try {
    process.kill(Number(match[1]), 0);
  } catch (err) {
    // The old process could have sealed its claim between our read and exit.
    return err.code === 'ESRCH' && fs.readFileSync(file, 'utf8') === contents;
  }
  return false;
}
// Files are write-once claims. Never automatically repeat an operation after
// the provider or WhatsApp may have accepted it, even on timeout or restart.
function createInboundGuard({ root, account = 'legacy-default', logEvent = () => {} }) {
  const base = path.join(root, '.inbound-v1');
  const waiting = new Set();
  let nextSweep = 0;

  async function sweep() {
    // Only one sweeper per account/day, including across worker restarts.
    const day = Math.floor(Date.now() / DAY);
    try {
      await fs.promises.writeFile(path.join(base, 'sweep-' + day), '', { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if (err.code === 'EEXIST') return;
      throw err;
    }
    const cutoff = Date.now() - RETENTION;
    for (const bucket of await fs.promises.readdir(base, { withFileTypes: true })) {
      if (bucket.isFile() && /^sweep-[0-9]+$/.test(bucket.name) && Number(bucket.name.slice(6)) < day) {
        await fs.promises.unlink(path.join(base, bucket.name));
      }
      if (!bucket.isDirectory() || !/^(?:[a-f0-9]{2}|chat-[a-f0-9]+)$/.test(bucket.name)) continue;
      const dir = path.join(base, bucket.name);
      for (const name of await fs.promises.readdir(dir)) {
        if (!/^(?:[a-f0-9]{64}|mid-[a-f0-9]+)(?:(?:[.]retry)*|[.]receipt)$/.test(name)) continue;
        const file = path.join(dir, name);
        try {
          if ((await fs.promises.lstat(file)).mtimeMs < cutoff) await fs.promises.unlink(file);
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      }
    }
  }

  function reserve(message, chat, route, delivery) {
    // An HD copy is claimed under its parent's ID, so whichever of the two
    // arrives first is handled and the other is a duplicate.
    const parent = dualUploadParent(message);
    const id = parent || messageId(message);
    // Hex preserves case on case-insensitive filesystems and keeps paths safe.
    const key = chat ? messageKey(id) : null;
    const meta = { route, messageKey: key, ...(parent && { dualUpload: true }) };
    const log = (event, data) => logEvent(event, { ...data, ...meta });
    if (route === 'accountant') {
      const trace = delivery || captureDelivery(message);
      meta.deliveryId = trace.deliveryId;
      log('accountant_inbound', trace);
    }
    if (!key) {
      log('inbound_missing_id');
      return null;
    }
    const scope = Buffer.from(JSON.stringify([account, chat])).toString('hex');
    const dir = path.join(base, 'chat-' + scope);
    const claim = path.join(dir, key);
    let file = claim;
    if (waiting.has(claim)) {
      log('inbound_duplicate', { phase: 'queued' });
      return null;
    }
    // A new exclusive file avoids unlinking another worker's recovery claim.
    // Keep ancestors fresh when recovering so cleanup cannot break the chain.
    while (fs.existsSync(file) && abandoned(file)) {
      const now = new Date();
      fs.utimesSync(file, now, now);
      file += '.retry';
    }
    if (fs.existsSync(file)) {
      log('inbound_duplicate', { phase: 'claimed' });
      return null;
    }
    waiting.add(claim);
    let claimed = false,
      sealed = false;
    return {
      key,
      receiptPointer: claim + '.receipt',
      log,
      begin() {
        try {
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
          fs.writeFileSync(file, 'preparing ' + process.pid + '\n', { flag: 'wx', mode: 0o600 });
          claimed = true;
        } catch (err) {
          if (err.code === 'EEXIST') log('inbound_duplicate', { phase: 'claimed' });
          else log('inbound_storage_error', { code: err.code });
          return false;
        }
        if (Date.now() >= nextSweep) {
          nextSweep = Date.now() + DAY;
          sweep().catch((err) => log('inbound_cleanup_error', { code: err.code }));
        }
        log('inbound_claimed');
        return true;
      },
      seal() {
        if (!claimed || sealed) return;
        fs.appendFileSync(file, 'started\n');
        sealed = true;
      },
      finish(outcome) {
        waiting.delete(claim);
        if (!claimed) return;
        try {
          if (!sealed && outcome === 'failed') {
            fs.unlinkSync(file);
            log('inbound_retryable');
          } else {
            fs.appendFileSync(file, outcome + '\n');
            log('inbound_finished', { outcome });
          }
        } catch (err) {
          log('inbound_storage_error', { code: err.code });
        }
        claimed = false;
      },
    };
  }
  return { reserve };
}

// Do not commit queued DMs to disk while their quiet timer is still pending.
// Only the winning messages enter the prompt, even with concurrent workers.
function createDirectInbox({ guard, delayMs, answerBatch }) {
  const batcher = createMessageBatcher({
    delayMs,
    async onFlush(contact, queued) {
      let outcome = 'failed';
      try {
        const items = queued.filter((item) => item.ticket.begin());
        if (!items.length) return;
        outcome = (await answerBatch(contact, items)) || 'done';
      } finally {
        for (const item of queued) item.ticket.finish(outcome);
      }
    },
  });
  return {
    push(contact, item) {
      const ticket = guard.reserve(item.message, item.message.from || contact, 'direct');
      if (!ticket) return;
      ticket.log('received', { contactId: contact, name: item.name, body: item.body });
      batcher.push(contact, { ...item, ticket });
    },
    flush: batcher.flush,
  };
}

module.exports = { createInboundGuard, createDirectInbox };
