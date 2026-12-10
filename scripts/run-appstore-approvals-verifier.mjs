import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const directory = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(directory, '.app-approval-' + crypto.randomUUID() + '.mjs');
try {
  // Exercise Node's HTTP/socket cancellation, as used by desktop Next. Bun's
  // node:http shim does not propagate this Unix-socket disconnect reliably.
  execFileSync('bun', ['build', path.join(directory, 'verify-appstore-approvals.ts'), '--target=node', '--format=esm', '--packages=external', '--outfile=' + output], { stdio: 'inherit' });
  execFileSync(process.execPath, [output], { stdio: 'inherit' });
} finally { fs.rmSync(output, { force: true }); }
