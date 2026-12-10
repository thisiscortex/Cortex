#!/usr/bin/env bun
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-app-automation-'));
const cwd = path.join(tempDir, 'project');
fs.mkdirSync(cwd, { recursive: true });
process.env.CORTEX_PROJECT_DIR = tempDir;

const projectId = `local-${crypto.createHash('sha256').update(cwd).digest('hex').slice(0, 32)}`;
const mockBin = createNodeCliFixture(tempDir, 'mock-codex', `
const readline = require('readline');
const directDynamicProbe = process.env.CODEX_DIRECT_DYNAMIC_PROBE === '1';
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') {
    if (message.params.capabilities?.experimentalApi !== true) process.exit(40);
    return send({ id: message.id, result: {} });
  }
  if (message.method === 'thread/start') {
    const namespace = message.params.dynamicTools?.find((tool) => tool.name === 'codex_app');
    if (directDynamicProbe) process.exit(43); // An existing session never moves to a new thread.
    if (!namespace?.tools?.some((tool) => tool.name === 'automation_update')) process.exit(41);
    send({ id: message.id, result: { thread: { id: 'new-tool-thread' } } });
    return;
  }
  if (message.method === 'thread/resume' && directDynamicProbe) {
    send({ id: message.id, result: { thread: { id: message.params.threadId } } });
    return;
  }
  if (message.method === 'thread/inject_items') return send({ id: message.id, result: {} });
  if (message.method === 'turn/start' && directDynamicProbe) {
    send({ id: message.id, result: { turn: { id: 'direct-turn-1' } } });
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'Existing thread resumed.' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    return;
  }
  if (message.method === 'turn/start') {
    send({ id: message.id, result: { turn: { id: 'turn-1' } } });
    send({ method: 'item/started', params: { item: { type: 'dynamicToolCall', tool: 'automation_update', arguments: {} } } });
    send({ method: 'item/tool/call', id: 'dynamic-1', params: {
      threadId: 'new-tool-thread', turnId: 'turn-1', callId: 'call-1', namespace: 'codex_app', tool: 'automation_update',
      arguments: { mode: 'create', kind: 'cron', name: 'Verified task', prompt: 'Inspect the project',
        rrule: 'RRULE:FREQ=MINUTELY;INTERVAL=5', status: 'ACTIVE', projectId: '${projectId}',
        model: 'gpt-5.6-luna', reasoningEffort: 'low', executionEnvironment: 'local', destination: 'local' }
    } });
    return;
  }
  if (message.id === 'dynamic-1') {
    if (!message.result?.success) process.exit(42);
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'Automation created.' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
});
`);

let disposeAppServerPool: (() => void) | null = null;

try {
  const [
    codexAppServer,
    { CORTEX_CODEX_APP_TOOLS, createCodexAppToolHandler },
    { conversationalAutomationSetupPrompt, providerSupports },
  ] = await Promise.all([
    import('../lib/engines/codex-app-server'),
    import('../lib/codex-app-tools'),
    import('../lib/provider-capabilities'),
  ]);
  disposeAppServerPool = codexAppServer.disposeAppServerPool;
  const { runAppServerTurn } = codexAppServer;
  assert.equal(providerSupports('codex', 'conversationalAutomation'), true);
  assert.equal(providerSupports('claude', 'conversationalAutomation'), true);
  assert.equal(providerSupports('meta', 'conversationalAutomation'), true);
  assert.match(conversationalAutomationSetupPrompt('codex') || '', /built-in scheduling tools/);
  assert.doesNotMatch(
    conversationalAutomationSetupPrompt('meta') || '',
    /Codex|codex_app/,
    'Meta setup copy must stay provider-neutral and readable',
  );
  assert.match(conversationalAutomationSetupPrompt('claude') || '', /create_scheduled_task/);
  assert.match(conversationalAutomationSetupPrompt('meta') || '', /built-in scheduling tools/);
  const toolEvents: string[] = [];
  const result = await runAppServerTurn({
    binPath: mockBin.binPath,
    binArgsPrefix: mockBin.binArgsPrefix,
    cwd,
    prompt: 'Create the schedule',
    permissionMode: 'full',
    dynamicTools: CORTEX_CODEX_APP_TOOLS,
    onDynamicToolCall: createCodexAppToolHandler(cwd),
    onEvent: (event) => { if (event.type === 'tool') toolEvents.push(event.name); },
  });
  assert.equal(result.sessionId, 'new-tool-thread');
  assert.equal(result.reply, 'Automation created.');
  assert.deepEqual(toolEvents, ['automation_update']);

  const store = JSON.parse(fs.readFileSync(path.join(tempDir, 'native-automations.json'), 'utf8'));
  const task = store.tasks.find((candidate: any) => candidate.id === 'verified-task');
  assert.ok(task, 'the dynamic tool must persist a task');
  assert.equal(task.freshSession, true);
  assert.equal(task.sessionId, 'new-tool-thread');
  assert.equal(task.cwd, cwd);
  assert.equal(task.nextRunTime !== null, true);

  const directCallDynamicTools = [{
    type: 'namespace',
    name: 'codex_app',
    tools: [{
      type: 'function',
      name: 'call_direct_number_from_user_message',
      inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    }],
  }];
  const resumedDirect = await runAppServerTurn({
    binPath: mockBin.binPath,
    binArgsPrefix: mockBin.binArgsPrefix,
    cwd,
    sessionId: 'existing-codex-thread',
    prompt: 'diagnostic direct-call turn on an existing thread',
    permissionMode: 'full',
    env: { CODEX_DIRECT_DYNAMIC_PROBE: '1' },
    dynamicTools: directCallDynamicTools,
  });
  assert.equal(resumedDirect.sessionId, 'existing-codex-thread');
  assert.equal(resumedDirect.reply, 'Existing thread resumed.');
} finally {
  disposeAppServerPool?.();
  await removeVerifierTempDir(tempDir);
}

console.log('Codex app automation dynamic-tool verification passed.');
