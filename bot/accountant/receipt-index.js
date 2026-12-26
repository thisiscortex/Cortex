'use strict';

const fs = require('node:fs');
const path = require('node:path');

// A preflight retry of this ID reuses its first download, even if WhatsApp
// serves different bytes. No lookup by attachment, caption or timestamp.
function previousReceipt(company, pointer) {
  if (!fs.existsSync(pointer)) return null;
  if (!fs.lstatSync(pointer).isFile()) throw Error('Invalid receipt pointer.');
  const name = fs.readFileSync(pointer, 'utf8');
  if (!/^\d{8}-\d{6}-(?:unknown|\d+)(?:-\d+)?\.[a-z0-9]{1,8}$/.test(name))
    throw Error('Invalid receipt reference.');
  const prior = path.join(company.receiptsInboxDir, name);
  if (!fs.lstatSync(prior).isFile()) throw Error('Missing inbox receipt.');
  const relativePath = 'receipts/inbox/' + name;
  return {
    relativePath,
    promptLines: ['[Previously submitted attachment at ' + relativePath +
      '. Reconcile this same file with the ledger. Never append a second row.]'],
  };
}

function storeReceipt(pointer, absolutePath, bytes) {
  fs.writeFileSync(absolutePath, bytes, { flag: 'wx', mode: 0o600 });
  try {
    fs.writeFileSync(pointer, path.basename(absolutePath), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    fs.unlinkSync(absolutePath);
    throw error;
  }
}

module.exports = { previousReceipt, storeReceipt };
