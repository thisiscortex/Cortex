import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mcp-reporting-build-'));
const output = path.join(scratch, 'verify.mjs');
const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: root, env: process.env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};
try {
  run(process.env.CORTEX_BUN_BIN || 'bun', ['build', 'scripts/verify-appstore-mcp-reporting.ts',
    '--target=node', '--format=esm', '--outfile', output]);
  run(process.execPath, [output]);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
