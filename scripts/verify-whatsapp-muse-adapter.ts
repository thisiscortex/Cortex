import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ApprovalRequest } from '../lib/engines/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-muse-adapter-'));
const company = path.join(root, 'company');
const outside = path.join(root, 'outside');
fs.mkdirSync(company);
fs.mkdirSync(outside);
fs.symlinkSync(outside, path.join(company, 'escape'));

try {
  const { museMessengerApprovalDecision } = await import('../lib/messengers/provider-adapters/muse');
  const request = (kind: ApprovalRequest['kind'], reason?: string): ApprovalRequest => ({
    kind, title: 'fixture', reason, signature: `fixture:${kind}`,
  });
  assert.equal(museMessengerApprovalDecision('contact', company, request('file', path.join(company, 'read.txt'))), 'deny');
  assert.equal(museMessengerApprovalDecision('company', company, request('file', path.join(company, 'ledger.csv'))), 'allow');
  assert.equal(museMessengerApprovalDecision('company', company, request('file', path.join(outside, 'secret.txt'))), 'deny');
  assert.equal(museMessengerApprovalDecision('company', company, request('file', path.join(company, 'escape', 'secret.txt'))), 'deny');
  assert.equal(museMessengerApprovalDecision('company', company, request('command', company)), 'deny');
  assert.equal(museMessengerApprovalDecision('company', company, request('tool', company)), 'deny');
  assert.equal(museMessengerApprovalDecision('company', company, request('file')), 'deny');

  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pool = fs.readFileSync(path.join(repo, 'lib/meta-model-api/muse-code-pool.ts'), 'utf8');
  for (const flag of ['--permission-profile', '--disable-web-tools', '--disable-reminders', '--disable-request-user-input', '--no-foreign-personal-context', '--disable-shell', '--sandbox-network']) {
    assert(pool.includes(flag), `missing messenger Muse host flag ${flag}`);
  }
  assert.match(pool, /profile === 'messenger-contact' \? ':read-only' : ':ask-me'/);
  assert.match(pool, /profile === 'messenger-contact' \? \['--disable-write'\] : \[\]/);
  const turn = fs.readFileSync(path.join(repo, 'lib/meta-model-api/muse-code-turn.ts'), 'utf8');
  assert.match(turn, /'messenger-contact' : 'messenger-company'/);
  const adapter = fs.readFileSync(path.join(repo, 'lib/messengers/provider-adapters/muse.ts'), 'utf8');
  assert.match(adapter, /metaAccessMode\(\) !== 'subscription'/);
  assert.match(adapter, /onApproval: async \(request\) => museMessengerApprovalDecision/);
  console.log('WhatsApp Muse adapter verified: dedicated host profiles and canonical approval denial outside the company workspace.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
