#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-automation-'));
const cwd = path.join(stateDir, 'project');
fs.mkdirSync(cwd, { recursive: true });

const child = spawn(process.execPath, ['scripts/native-automation-mcp/server.mjs'], {
  cwd: root,
  env: {
    ...process.env,
    CORTEX_PROJECT_DIR: stateDir,
    CORTEX_AUTOMATION_PROVIDER: 'claude',
    CORTEX_AUTOMATION_CWD: cwd,
    CORTEX_AUTOMATION_SLUG: 'project',
    CORTEX_AUTOMATION_SESSION_ID: '',
    CORTEX_AUTOMATION_MODEL: 'claude-sonnet-4-6',
    CORTEX_AUTOMATION_REASONING: 'medium',
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let buffer = '';
const messages = [];
const waiters = new Map();
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line); messages.push(message);
    const waiter = waiters.get(message.id);
    if (waiter) { waiters.delete(message.id); waiter.resolve(message); }
  }
});
let stderr = '';
child.stderr.setEncoding('utf8'); child.stderr.on('data', (chunk) => { stderr += chunk; });

function request(id, method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${method}: ${stderr}`)), 5000);
    waiters.set(id, { resolve: (value) => { clearTimeout(timeout); resolve(value); } });
  });
}

try {
  const { providerSupports } = await import('../lib/provider-capabilities.ts');
  const { nativeAutomationMcpSpawnSpec, codexNativeAutomationMcpArgs } = await import('../lib/native-automation-mcp.ts');
  for (const provider of ['claude', 'codex', 'local', 'antigravity', 'grok']) {
    assert.equal(providerSupports(provider, 'conversationalAutomation'), true, `${provider} should expose schedule setup`);
  }
  const localSpec = nativeAutomationMcpSpawnSpec({ provider: 'local', cwd, slug: 'project', sessionId: 'local-session' });
  assert.ok(localSpec, 'Local LLM must receive the same scheduler MCP server');
  assert.match(codexNativeAutomationMcpArgs(localSpec).join('\n'), /mcp_servers\.cortex_automations/);
  const initialized = await request(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify', version: '1' } });
  assert.equal(initialized.result.serverInfo.name, 'cortex-native-automations');
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  const listed = await request(2, 'tools/list', {});
  assert.ok(listed.result.tools.some((tool) => tool.name === 'create_scheduled_task'));
  const created = await request(3, 'tools/call', { name: 'create_scheduled_task', arguments: {
    name: 'Claude verified task', prompt: 'Inspect this project', rrule: 'RRULE:FREQ=MINUTELY;INTERVAL=5', status: 'ACTIVE',
  } });
  assert.equal(created.result.isError, undefined);
  const task = JSON.parse(created.result.content[0].text).task;
  assert.equal(task.provider, 'claude');
  assert.equal(task.freshSession, true);
  assert.ok(task.nextRunTime);
  const stored = JSON.parse(fs.readFileSync(path.join(stateDir, 'native-automations.json'), 'utf8')).tasks[0];
  assert.equal(stored.cwd, cwd);
  assert.equal(stored.model, 'claude-sonnet-4-6');
  const updated = await request(4, 'tools/call', { name: 'update_scheduled_task', arguments: { id: task.id, status: 'PAUSED' } });
  assert.equal(JSON.parse(updated.result.content[0].text).task.status, 'PAUSED');
  const deleted = await request(5, 'tools/call', { name: 'delete_scheduled_task', arguments: { id: task.id } });
  assert.equal(JSON.parse(deleted.result.content[0].text).ok, true);
} finally {
  child.kill();
  fs.rmSync(stateDir, { recursive: true, force: true });
}

console.log('Claude native automation MCP verification passed.');
