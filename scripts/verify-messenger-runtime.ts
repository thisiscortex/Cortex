import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { messengerSource } from './messenger-runtime-source.mjs';

// The package owns the integration harness; Core only offers the familiar command.
const child = spawn('bun', [messengerSource('scripts', 'verify-appstore.ts')], {
  stdio: 'inherit',
  env: { ...process.env, CORTEX_CORE_DIR: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') },
});
child.on('error', () => { console.error('Could not run the messenger owner verifier.'); process.exitCode = 1; });
child.on('close', (code) => { process.exitCode = code ?? 1; });
