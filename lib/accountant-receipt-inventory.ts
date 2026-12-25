import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from '../bot/accountant/config';
import type { AccountantCompany } from './accountant-config';

// Reconcile only paths recorded by the company's ledger. Never sweep a raw
// attachment into Google just because it was received in a group.
export function ledgerFiles(workspace: string, questions?: Set<string>): Set<string> {
  const ledger = path.join(workspace, 'ledger.csv');
  const files = new Set<string>();
  if (!fs.existsSync(ledger)) return files;
  if (!fs.lstatSync(ledger).isFile()) throw new Error('Invalid receipt ledger.');
  const [header, ...rows] = parseCsv(fs.readFileSync(ledger, 'utf8'));
  const column = header?.indexOf('receipt_file') ?? -1;
  if (column < 0) return files;
  const status = header.indexOf('status');
  for (const row of rows) {
    const file = row[column];
    if (file && /^receipts\/recorded\/[^/\\\x00-\x1f]+\.(png|jpe?g|gif|webp|heic|heif|avif|pdf)$/i.test(file)) {
      files.add(file);
      if (row[status]?.trim() === 'needs_review') questions?.add(file);
    }
  }
  return files;
}

export function receiptInventory(companiesDir: string, companies: AccountantCompany[]) {
  const items: { company: AccountantCompany; file: string; key: string; needsReview: boolean }[] = [];
  for (const company of companies) {
    const workspace = path.join(companiesDir, company.slug);
    try {
      if (!fs.existsSync(workspace) || !fs.lstatSync(workspace).isDirectory()) continue;
      const questions = new Set<string>();
      for (const file of ledgerFiles(workspace, questions)) {
        items.push({ company, file, needsReview: questions.has(file), key: company.slug + ':' + file });
      }
    } catch { /* A ledger can be mid-write. Recheck it on the next pass. */ }
  }
  return items;
}

export function recoverInboxReceipt(workspace: string, file: string) {
  const target = path.join(workspace, file);
  if (fs.existsSync(target)) return;
  const inbox = path.join(workspace, 'receipts', 'inbox', path.basename(file));
  const root = fs.realpathSync(workspace);
  if (!fs.existsSync(inbox) || !fs.lstatSync(inbox).isFile()
      || fs.realpathSync(inbox) !== path.join(root, 'receipts', 'inbox', path.basename(file))
      || fs.realpathSync(path.dirname(target)) !== path.join(root, 'receipts', 'recorded')) return;
  // Create exclusively: never replace a file if the bot won the race.
  try {
    fs.linkSync(inbox, target);
    fs.unlinkSync(inbox);
  } catch (error) {
    if (!fs.existsSync(target)) throw error;
  }
}
