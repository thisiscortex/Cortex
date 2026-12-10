#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { startMcpWorkerSupervisor } from '../mcp-worker-supervisor.mjs';

startMcpWorkerSupervisor({
  workerPath: fileURLToPath(new URL('./mcp-supervisor-worker.mjs', import.meta.url)),
  workerEnv: { ...process.env },
  label: 'fixture',
});
