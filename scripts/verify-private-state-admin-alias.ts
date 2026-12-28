// Simulates Windows so the built-in Administrator case runs on any host. It is
// its own process because both modules cache the Windows SID.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { assertPrivateState } from '../lib/private-state';

const require = createRequire(import.meta.url);
const electron = require('../electron/private-state.js') as {
  assertPrivateState(target: string, kind: 'file'): void;
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-admin-alias-'));
const target = path.join(root, 'secret.json');
fs.writeFileSync(target, '{}');

const originalSpawnSync = childProcess.spawnSync;
const originalReadFileSync = fs.readFileSync;
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
let sid = 'S-1-5-21-111-222-333-500';
let dacl = 'D:PAI(A;;FA;;;SY)(A;;FA;;;LA)';

childProcess.spawnSync = ((command: string) => ({
  status: 0,
  stdout: command === 'whoami.exe' ? `"host\\user","${sid}"` : '',
  stderr: '',
})) as unknown as typeof childProcess.spawnSync;
fs.readFileSync = ((file: fs.PathOrFileDescriptor, options?: unknown) => (
  path.basename(String(file)).startsWith('cortex-private-acl-')
    ? `secret.json\r\n${dacl}\r\n`
    : originalReadFileSync(file, options as never)
)) as typeof fs.readFileSync;
Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });

try {
  assertPrivateState(target, 'file');
  electron.assertPrivateState(target, 'file');

  // `LA` next to the current user's own entry is still an extra trustee.
  dacl = `D:PAI(A;;FA;;;SY)(A;;FA;;;LA)(A;;FA;;;${sid})`;
  assert.throws(() => assertPrivateState(target, 'file'), /only to the current user and SYSTEM/);
  assert.throws(() => electron.assertPrivateState(target, 'file'), /only to the current user and SYSTEM/);
} finally {
  Object.defineProperty(process, 'platform', platform);
  childProcess.spawnSync = originalSpawnSync;
  fs.readFileSync = originalReadFileSync;
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('Private-state built-in Administrator alias verification passed.');
