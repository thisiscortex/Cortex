// Which WhatsApp account does which job. The worker process is a fake: nothing
// here opens WhatsApp Web or sends a message.
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-roles-'));
process.env.CORTEX_PROJECT_DIR = root;

const spawned: Array<{ env: Record<string, string>; child: FakeChild }> = [];
class FakeChild extends EventEmitter {
  pid = 4_000_000 + spawned.length;
  exitCode: number | null = null;
  connected = true;
  send(message: { type?: string }, done?: (error: Error | null) => void) {
    done?.(null);
    if (message.type === 'cortex-stop') queueMicrotask(() => this.exit());
    return true;
  }
  kill() { this.exit(); return true; }
  exit() {
    if (this.exitCode !== null) return;
    this.exitCode = 0;
    this.emit('close', 0);
  }
}

const childProcess = await import('node:child_process');
mock.module('child_process', () => ({
  ...childProcess,
  spawn: (_bin: string, _args: string[], options: { env: Record<string, string> }) => {
    const child = new FakeChild();
    spawned.push({ env: options.env, child });
    return child;
  },
}));
mock.module('../lib/messengers/runtime', () => ({
  resolveMessengerRuntime: () => ({ script: path.join(root, 'worker.js'), env: { CORTEX_ACCOUNTANT_ENABLED: '1' } }),
  reapMessengerOrphan: () => false,
}));
mock.module('../lib/sidecar-process', () => ({
  clearSidecarPidFile: () => {},
  terminateProcessGroup: () => {},
  drainDetachedProcessGroup: async () => {},
  registerParentExitCleanup: () => () => {},
  terminateDetachedProcessGroup: () => {},
  writeSidecarPidFile: () => {},
}));

try {
  // A registry written before roles existed, with a linked second number.
  const oldId = `wa_${'a'.repeat(24)}`;
  const registryFile = path.join(root, 'whatsapp-accounts.json');
  fs.writeFileSync(registryFile, JSON.stringify({ version: 1, accounts: [
    { id: 'legacy-default', label: 'Personal', linkedNumber: '84900000001' },
    { id: oldId, label: 'Shop', linkedNumber: '84900000002' },
  ] }));

  const accounts = await import('../lib/messengers/whatsapp-accounts');
  const manager = await import('../lib/bot-manager');
  assert.deepEqual(accounts.listWhatsAppAccounts().map((a) => a.accountant), [true, true], 'existing accounts keep handling Accountant');
  assert.equal(accounts.whatsappAccountPaths('legacy-default').authDir, path.join(root, '.wwebjs_auth'), 'the linked session does not move');
  assert.equal(accounts.defaultAccountantAccountId(), 'legacy-default');

  accounts.writeWhatsAppAccountSettings('legacy-default', {
    ...accounts.readWhatsAppAccountSettings('legacy-default'), enabled: true, defaultProvider: 'codex',
  });
  const added = accounts.createWhatsAppAccount('Books');
  assert.equal(added.accountant, false, 'a new number is not used for Accountant until chosen');
  assert.equal(accounts.readWhatsAppAccountSettings(added.id).enabled, false, 'a new number does not auto-reply until chosen');
  assert.equal(accounts.readWhatsAppAccountSettings('legacy-default').enabled, true);
  accounts.renameWhatsAppAccount('legacy-default', 'Support');
  assert.equal(accounts.getWhatsAppAccount(added.id).accountant, false, 'other registry writes keep the role');

  const env = () => spawned.at(-1)!.env.CORTEX_ACCOUNTANT_ENABLED;
  assert.deepEqual(await manager.setAccountantRole('legacy-default', false, true), { ok: true, restarted: false });
  assert.equal(spawned.length, 0, 'changing a stopped account starts nothing');
  assert.equal(accounts.defaultAccountantAccountId(), oldId);
  manager.startBot({ accountId: 'legacy-default', accountantEnabled: true });
  assert.equal(env(), '0', 'the role wins over the entitlement and an inherited environment value');
  await assert.rejects(manager.refreshBotGroups('legacy-default'), /not used for Accountant/);

  await manager.setAccountantRole(added.id, true, true);
  manager.startBot({ accountId: added.id, accountantEnabled: true });
  assert.equal(env(), '1');
  assert.equal(spawned.at(-1)!.env.CORTEX_WHATSAPP_ACCOUNT_ID, added.id);
  const statuses = manager.getAllBotStatuses();
  assert.deepEqual(statuses.map((a) => [a.label, a.autoReply, a.accountant]), [
    ['Support', true, false], ['Shop', false, true], ['Books', false, true],
  ]);

  // A running account restarts to apply the change, on the same session.
  const before = spawned.length;
  const running = spawned.at(-1)!;
  running.child.emit('message', { type: 'contact-turn-started', key: 'busy' });
  const busy = await manager.setAccountantRole(added.id, false, true);
  assert.equal(busy.ok, false, 'a reply in progress is not interrupted');
  assert.equal(accounts.getWhatsAppAccount(added.id).accountant, true);
  running.child.emit('message', { type: 'contact-turn-ended', key: 'busy' });
  assert.deepEqual(await manager.setAccountantRole(added.id, false, true), { ok: true, restarted: true });
  assert.equal(spawned.length, before + 1);
  assert.equal(env(), '0');
  assert.equal(spawned.at(-1)!.env.CORTEX_WHATSAPP_AUTH_DIR, running.env.CORTEX_WHATSAPP_AUTH_DIR);

  assert.deepEqual(await manager.setAccountantRole(added.id, true, false), { ok: true, restarted: false }, 'without the entitlement the worker would not change');
  assert.equal(spawned.length, before + 1);

  console.log('WhatsApp account role verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
