import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getWindowsCallAudioRebootStatus,
  recordWindowsCallAudioSetup,
} from '../lib/call-assistant/windows-reboot';
import { normalizeCallAssistantSetupStatus } from '../components/appstore/callAssistantSetupStatus';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-reboot-'));
assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
const file = path.join(root, 'windows-reboot.json');
const legacyLog = path.join(root, 'install-call-assistant.log');
const oldBoot = '2026-10-10T01:00:00.000Z';
const setup = Date.parse('2026-10-12T09:00:00.000Z');
const newBoot = '2026-10-12T10:00:00.000Z';
const status = (currentBoot: string | null, installed = true) => getWindowsCallAudioRebootStatus({
  platform: 'win32', installed, currentBoot, file, legacyLog,
});
try {
  assert.equal(status(oldBoot, false).status, 'not_required');
  assert.equal(status(oldBoot).status, 'unknown', 'no evidence cannot prove a reboot');
  recordWindowsCallAudioSetup({ bootAtSetup: oldBoot, file, legacyLog, now: setup });
  assert.equal(status(oldBoot).status, 'pending');
  assert.equal(status(oldBoot).required, true);
  assert.match(status(oldBoot).message || '', /Restart Windows/);
  const firstReceipt = fs.readFileSync(file, 'utf8');
  recordWindowsCallAudioSetup({ bootAtSetup: oldBoot, file, legacyLog, now: setup + 60_000 });
  assert.equal(fs.readFileSync(file, 'utf8'), firstReceipt, 'retry/reopen preserves the pending receipt');
  assert.equal(status(oldBoot).status, 'pending', 'Cortex restart/sleep/Fast Startup with the same OS boot cannot clear the notice');
  assert.equal(status(newBoot).status, 'verified');
  assert.equal(status(newBoot).required, false);
  recordWindowsCallAudioSetup({ bootAtSetup: newBoot, file, legacyLog, now: setup + 7_200_000, force: true });
  assert.equal(status(newBoot).status, 'pending', 'a new driver install requires a new reboot');
  assert.equal(status(null).status, 'unknown', 'failed OS probe must not confirm a reboot');
  assert.equal(status('bad boot').status, 'unknown');
  recordWindowsCallAudioSetup({ bootAtSetup: null, file, legacyLog, now: setup, force: true });
  assert.equal(status(oldBoot).status, 'pending', 'recovered probe before setup is still pending');
  assert.equal(status(newBoot).status, 'verified', 'reboot after a setup with failed boot capture can be verified');
  fs.unlinkSync(file);
  fs.writeFileSync(legacyLog, `[2026-10-12T09:00:00.000Z] [install] succeeded\n[2026-10-12T11:00:00.000Z] [install] failed: exited with code 1\n`);
  assert.equal(status(oldBoot).status, 'pending', 'old successful installs migrate from their exact audit timestamp');
  assert.equal(status(newBoot).status, 'verified');
  fs.writeFileSync(file, '{broken');
  assert.equal(status(newBoot).status, 'unknown', 'corrupt receipt must not fall back to an older install');
  fs.unlinkSync(file);
  const linkedTarget = path.join(root, 'removed-target');
  fs.mkdirSync(linkedTarget);
  fs.symlinkSync(linkedTarget, file, process.platform === 'win32' ? 'junction' : 'dir');
  fs.rmdirSync(linkedTarget);
  assert.equal(status(newBoot).status, 'unknown', 'a dangling receipt link must not fall back to an older install');
  fs.unlinkSync(file);
  assert.equal(getWindowsCallAudioRebootStatus({ installed: true, platform: 'darwin', currentBoot: null, file }).status, 'not_required');

  const valid = { windowsReboot: status(null), restartRequired: true, restartMessage: 'Restart Windows.' };
  assert.equal(normalizeCallAssistantSetupStatus(valid).windowsReboot.status, 'unknown');
  assert.throws(() => normalizeCallAssistantSetupStatus({ ...valid, windowsReboot: { status: 'verified', required: true, message: '' } }));
  assert.throws(() => normalizeCallAssistantSetupStatus({ ...valid, windowsReboot: { status: 'pending', required: false, message: '' } }));
  console.log('PASS: persisted Windows reboot proof, app restarts, probe failures, reinstall, legacy audit migration and safe UI status.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
