#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMcpWorkerSupervisor } from '../mcp-worker-supervisor.mjs';

const file = process.argv[2] || '';
const fail = (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};

if (!path.isAbsolute(file) || path.basename(file) !== 'capability.json'
  || !path.basename(path.dirname(file)).startsWith('cortex-mcp-handoff-')) {
  fail('Cortex MCP launch handoff is invalid.');
}

let payload;
try {
  const stat = fs.lstatSync(file);
  const parent = fs.lstatSync(path.dirname(file));
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > 256 * 1024
    || !parent.isDirectory() || parent.isSymbolicLink()
    || (uid !== null && (stat.uid !== uid || parent.uid !== uid))) throw new Error('unsafe handoff');
  payload = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  fail('Cortex MCP launch handoff could not be read.');
} finally {
  try { fs.unlinkSync(file); } catch { /* Validation below reports an unusable payload. */ }
  try { fs.rmdirSync(path.dirname(file)); } catch { /* Empty private directory cleanup. */ }
}

const keys = payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload).sort() : [];
if (keys.join(',') !== 'env,expiresAt,version' || payload.version !== 1
  || !Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= Date.now()
  || !payload.env || typeof payload.env !== 'object' || Array.isArray(payload.env)) {
  fail('Cortex MCP launch handoff is invalid or expired.');
}
for (const [key, value] of Object.entries(payload.env)) {
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(key) || typeof value !== 'string' || value.length > 128 * 1024) {
    fail('Cortex MCP launch environment is invalid.');
  }
}

const inheritedEnv = { ...process.env };
delete inheritedEnv.CORTEX_MCP_TEST_CRASH_BEFORE_CONNECT;
delete inheritedEnv.CORTEX_MCP_TEST_CRASH_GENERATION_ONE;
delete inheritedEnv.CORTEX_MCP_TEST_CRASH_ALL_GENERATIONS;
startMcpWorkerSupervisor({
  workerPath: fileURLToPath(new URL('./server.mjs', import.meta.url)),
  workerEnv: { ...inheritedEnv, ...payload.env, ELECTRON_RUN_AS_NODE: '1' },
  label: 'cortex',
});
