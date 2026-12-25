'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function storeReceipt({ company, ticket, message, buffer, absolutePath, logEvent }) {
  // Different message IDs can carry the same original invoice. Keep an
  // immutable company-local pointer, never copy an already recorded file.
  if (ticket.key) {
    const digest = createHash('sha256').update(buffer).digest('hex');
    const caption = createHash('sha256')
      .update(String(message.body || '').trim())
      .digest('hex');
    const index = path.join(company.workdir, 'receipts', '.fingerprints');
    fs.mkdirSync(index, { recursive: true, mode: 0o700 });
    const pointer = path.join(index, digest);
    try {
      fs.writeFileSync(pointer, JSON.stringify({ name: path.basename(absolutePath), caption }), {
        flag: 'wx',
        mode: 0o600,
      });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (!fs.lstatSync(pointer).isFile()) throw Error('Invalid receipt index.');
      const { name, caption: previous } = JSON.parse(fs.readFileSync(pointer, 'utf8'));
      if (!/^\d{8}-\d{6}-(?:unknown|\d+)(?:-\d+)?\.[a-z0-9]{1,8}$/.test(name))
        throw Error('Invalid receipt reference.');
      const recorded = path.join(company.receiptsRecordedDir, name);
      const archived = fs.existsSync(recorded);
      const prior = archived ? recorded : path.join(company.receiptsInboxDir, name);
      const relative = path.relative(company.workdir, prior).split(path.sep).join('/');
      if (!fs.existsSync(prior)) {
        // Never create another voucher just because an indexed file was removed.
        logEvent('receipt_reference_missing', { company_slug: company.slug, file: relative });
        return {
          promptLines: [
            '[An identical receipt was previously submitted but its file is missing. Ask the owner to reconcile it. Do not record it again.]',
          ],
        };
      }
      const stat = fs.lstatSync(prior);
      if (!stat.isFile() || stat.size !== buffer.length || !fs.readFileSync(prior).equals(buffer)) {
        throw Error('Receipt index does not match the saved file.');
      }
      logEvent('receipt_duplicate', { company_slug: company.slug, file: relative, archived });
      if (archived) {
        if (caption === previous) return { ignored: true, reason: 'duplicate_receipt', repeated: true };
        return {
          ignored: true,
          reason: 'duplicate_receipt',
          promptLines: [
            '[This exact attachment is already recorded as ' +
              relative +
              '. Answer questions or apply explicit corrections only. Do not add a row or emit a recorded trailer.]',
          ],
        };
      }
      return {
        relativePath: relative,
        promptLines: [
          '[Previously submitted attachment at ' +
            relative +
            '. Reconcile this same file with the ledger. Never append a second row.]',
        ],
      };
    }
    try {
      fs.writeFileSync(absolutePath, buffer, { flag: 'wx', mode: 0o600 });
    } catch (err) {
      fs.unlinkSync(pointer);
      throw err;
    }
  } else {
    fs.writeFileSync(absolutePath, buffer, { flag: 'wx', mode: 0o600 });
  }
  return null;
}

module.exports = { storeReceipt };
