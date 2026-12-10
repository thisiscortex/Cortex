#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { startMcpWorkerSupervisor } from '../mcp-worker-supervisor.mjs';

startMcpWorkerSupervisor({
  workerPath: fileURLToPath(new URL('./server.mjs', import.meta.url)),
  workerEnv: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  label: 'cortex-context',
});
