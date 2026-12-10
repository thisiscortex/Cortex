#!/usr/bin/env bun
/** Live semantic verification for Jarvis current-session text recall.
 * Requires `codex login`; reads but never resumes or mutates the target session. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexBrowserDisabledConfig } from '../lib/codex-browser-policy';
import { getEngine } from '../lib/engines';
import { findCodexBin } from '../lib/paths';
import { REALTIME_FEATURE_CONFIG } from '../lib/voice/codex-realtime-protocol';
import { compactRealtimeSessionRecall } from '../lib/voice/realtime-executor-session';
import {
  REALTIME_RELAY_NAMESPACE,
  REALTIME_RELAY_SESSION_RECALL_TOOL,
  RELAY_INSTRUCTIONS,
  RELAY_TOOLS,
  realtimeRelayProcessEnv,
} from '../lib/voice/realtime-relay-tools';
import { JsonRpcHarness, type RpcMessage } from './verify-codex-realtime-voice';

const sessionId = process.argv[2]?.trim();
if (!sessionId) throw new Error('Usage: bun scripts/verify-jarvis-session-read-live.ts <codex-session-id>');

function objectValue(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

function threadIdFrom(value: unknown): string {
  const result = objectValue(value);
  const thread = objectValue(result.thread);
  return typeof thread.id === 'string' ? thread.id : typeof result.threadId === 'string' ? result.threadId : '';
}

function toolResult(summary: string): Record<string, unknown> {
  return {
    success: true,
    contentItems: [{
      type: 'inputText',
      text: JSON.stringify({ status: 'completed', readOnly: true, summary }),
    }],
  };
}

function completedAnswer(notifications: RpcMessage[], turnId: string): string {
  let answer = '';
  for (const notification of notifications) {
    const params = objectValue(notification.params);
    if (notification.method === 'item/agentMessage/delta' && typeof params.delta === 'string') answer += params.delta;
    if (notification.method === 'item/completed') {
      const item = objectValue(params.item);
      if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text.length > answer.length) answer = item.text;
    }
  }
  assert.ok(answer.trim(), `turn ${turnId} completed without an observable answer`);
  return answer.trim();
}

const engine = getEngine('codex');
const matches = engine.listProjects().flatMap(project => (
  project.sessions
    .filter(session => session.sessionId === sessionId)
    .map(session => ({ project, session }))
));
assert.equal(matches.length, 1, `target session must have one Codex catalog owner, got ${matches.length}`);
const { project } = matches[0];
const conversation = engine.readSession(project.slug, sessionId);
const question = 'Read the text history of the current session and tell me what next step we settled on for Accountant. Do not read files, do not run tasks.';
const packet = compactRealtimeSessionRecall(conversation, question);
assert.match(packet, /Accountant/i);
assert.match(packet, /Start new session/i);

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-jarvis-session-read-live-'));
const child = spawn(findCodexBin(), [
  'app-server',
  '-c', REALTIME_FEATURE_CONFIG,
  '-c', 'mcp_servers={}',
  ...codexBrowserDisabledConfig().flatMap(entry => ['-c', entry]),
], {
  cwd,
  env: realtimeRelayProcessEnv() as NodeJS.ProcessEnv,
  stdio: ['pipe', 'pipe', 'pipe'],
});
const rpc = new JsonRpcHarness(child);

try {
  await rpc.request('initialize', {
    clientInfo: { name: 'cortex-jarvis-session-read-verifier', title: 'Jarvis session read verifier', version: '1.0.0' },
    capabilities: { experimentalApi: true },
  });
  rpc.notify('initialized', {});
  const catalog = objectValue(await rpc.request('model/list', { limit: 100 }));
  const models = Array.isArray(catalog.data) ? catalog.data.map(objectValue) : [];
  const selected = models.find(model => model.isDefault === true) || models[0];
  const model = selected?.model || selected?.id;
  assert.equal(typeof model, 'string', 'model/list advertised no runnable model');

  const threadId = threadIdFrom(await rpc.request('thread/start', {
    cwd,
    model,
    ephemeral: true,
    sandbox: 'read-only',
    approvalPolicy: 'never',
    developerInstructions: RELAY_INSTRUCTIONS,
    dynamicTools: RELAY_TOOLS,
  }));
  assert.ok(threadId, 'relay thread/start returned no thread id');

  const notificationStart = rpc.notifications.length;
  const requestStart = rpc.serverRequests.length;
  const started = objectValue(await rpc.request('turn/start', {
    threadId,
    input: [{ type: 'text', text: question, text_elements: [] }],
  }));
  const turnId = String(objectValue(started.turn).id || '');
  assert.ok(turnId, 'turn/start returned no turn id');

  let requestCursor = requestStart;
  let notificationCursor = notificationStart;
  const observed: RpcMessage[] = [];
  let recallCalls = 0;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    while (requestCursor < rpc.serverRequests.length) {
      const request = rpc.serverRequests[requestCursor++];
      assert.equal(request.method, 'item/tool/call');
      const call = objectValue(request.params);
      assert.equal(call.namespace, REALTIME_RELAY_NAMESPACE);
      assert.equal(call.tool, REALTIME_RELAY_SESSION_RECALL_TOOL,
        `history question used the wrong relay tool: ${String(call.tool)}`);
      assert.equal('sessionId' in objectValue(call.arguments), false);
      recallCalls += 1;
      rpc.respond(request.id!, toolResult(packet));
    }
    while (notificationCursor < rpc.notifications.length) {
      const notification = rpc.notifications[notificationCursor++];
      observed.push(notification);
      if (notification.method !== 'turn/completed') continue;
      const turn = objectValue(objectValue(notification.params).turn);
      if (turn.id && turn.id !== turnId) continue;
      assert.equal(turn.status, 'completed');
      assert.equal(recallCalls, 1, 'history question must call read_session exactly once');
      const answer = completedAnswer(observed, turnId);
      assert.match(answer, /Accountant/i);
      assert.match(answer, /new session|Start new session/i);
      console.log(JSON.stringify({ sessionId, title: conversation.title, visibleMessages: conversation.messages.length, packetChars: packet.length, tool: REALTIME_RELAY_SESSION_RECALL_TOOL, answer }, null, 2));
      process.exitCode = 0;
      break;
    }
    if (process.exitCode === 0 && observed.some(item => item.method === 'turn/completed')) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  if (!observed.some(item => item.method === 'turn/completed')) throw new Error('session-read verification timed out');
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise(resolve => setTimeout(resolve, 250));
  if (child.exitCode === null) try { child.kill('SIGKILL'); } catch {}
  fs.rmSync(cwd, { recursive: true, force: true });
}
