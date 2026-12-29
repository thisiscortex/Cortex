import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import ts from 'typescript';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { codexCortexMcpArgs, cortexMcpSpawnSpec } from '../lib/cortex-mcp';
import { mcpTransportFailure } from '../lib/engines/codex-app-server';
import {
  adoptInternalBrowserCapabilities,
  mintInternalBrowserCapability,
  internalBrowserCapabilitySessionId,
  internalBrowserCapabilityWorkspaceOwner,
  revokeInternalBrowserCapabilities,
  validateInternalBrowserCapability,
} from '../lib/internal-browser-capability';

// A RegExp anchor pins the wiring (a `cortex:` capability gated on cortexContext
// that calls cortexMcpSpawnSpec) without freezing incidental argument spelling,
// such as the Codex lease the spec is built with.
for (const [file, anchors] of Object.entries<Array<string | RegExp>>({
  'lib/engines/claude.ts': ['cortexMcpSpawnSpec', 'cortex: {', 'isClaudeMcpTool', 'canHold: () => !mcpTransportUnhealthy'],
  'lib/codex-harness-capabilities.ts': [/cortex:\s*input\.cortexContext\s*\?\s*cortexMcpSpawnSpec\(/],
  'lib/engines/codex.ts': ['codexHarnessCapabilities({', "provider: 'codex'"],
  'lib/engines/meta.ts': ['codexHarnessCapabilities({', "provider: 'meta'"],
  'lib/engines/local.ts': ['cortex: cortexContext ? cortexMcpSpawnSpec(cortexContext) : null'],
  'lib/antigravity-cli-runner.ts': ['CORTEX_MCP_NAME', 'cortexSpec'],
  'lib/grok-cli-runner.ts': ['CORTEX_TABLE', 'cortexSpec'],
  'lib/kimi-cli-runner.ts': ["stdioMcpServer('cortex'"],
  'lib/engines/codex-app-server.ts': [/cortex:\s*options\.cortex\b/, /if \(options\.cortex\) args\.push\(\.\.\.codexCortexMcpArgs\(options\.cortex\)\)/],
  'lib/voice/codex-realtime-session.ts': ['voiceSessionId: realtimeHandle', 'voiceSessionId: session.id'],
  'components/chat/composer/ChatComposer.tsx': ["action === 'mute_microphone'", "action === 'undeafen_output'"],
  'app/api/voice/realtime/events/route.ts': ["case 'cortex/realtime/audio-control'"],
  'electron/copy-assets.mjs': ['scripts/cortex-mcp/server.mjs', 'scripts/cortex-context-mcp/launcher.mjs', 'scripts/mcp-worker-supervisor.mjs', 'voice-audio-controls', 'scripts/cortex-mcp/side-chat-tools.mjs', 'scripts/cortex-mcp/session-delegation-tools.mjs', 'scripts/cortex-mcp/mcp-management-tools.mjs'],
  'app/api/local-llm/agent/route.ts': ['X-Cortex-Capability', 'local_llm_plan_install'],
  'lib/local-llm-install.ts': ['planLocalLlmInstall', 'confirmLocalLlmInstall', 'getLocalLlmInstallStatus'],
  'cortex-skills/local-llm/SKILL.md': ['local_llm_plan_install', 'local_llm_confirm_install'],
})) {
  const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
  for (const anchor of anchors) {
    const present = typeof anchor === 'string' ? source.includes(anchor) : anchor.test(source);
    assert.ok(present, `${file} is missing Cortex MCP anchor: ${anchor}`);
  }
}

assert.deepEqual(mcpTransportFailure({
  type: 'mcpToolCall', server: 'cortex', tool: 'capability_snapshot', readOnlyHint: true,
  status: 'failed', error: { message: 'tool call failed: Transport closed' },
}), { server: 'cortex', tool: 'capability_snapshot', readOnly: true, message: 'transport_closed' });
assert.deepEqual(mcpTransportFailure({
  type: 'McpToolCall', server: 'google_cloud', tool: 'google_cloud_status',
  status: 'failed', error: 'Connection closed',
}), { server: 'google_cloud', tool: 'google_cloud_status', readOnly: false, message: 'transport_closed' });
assert.equal(mcpTransportFailure({
  type: 'McpToolCall', server: 'other', tool: 'x', status: 'failed', error: { message: 'Transport closed' },
})?.server, 'other');
assert.equal(mcpTransportFailure({
  type: 'McpToolCall', server: 'cortex_context', tool: 'read_capability', status: 'failed', error: { message: 'permission denied' },
}), null);

await verifyWorkerRequestGenerationIsolation();

const requests: Array<{ method: string; url: string; body: Record<string, unknown>; capability?: string; turnId?: string; hostCapability?: string }> = [];
const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const fakeCortex = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  req.on('end', () => {
    let body: Record<string, unknown> = {};
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { /* fixture rejects nothing */ }
    requests.push({
      method: req.method || '',
      url: req.url || '',
      body,
      capability: typeof req.headers['x-cortex-browser-capability'] === 'string'
        ? req.headers['x-cortex-browser-capability']
        : undefined,
      turnId: typeof req.headers['x-cortex-turn-id'] === 'string' ? req.headers['x-cortex-turn-id'] : undefined,
      hostCapability: typeof req.headers['x-cortex-capability'] === 'string' ? req.headers['x-cortex-capability'] : undefined,
    });
    if (req.url === '/api/local-llm/agent') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        action: body.action,
        received: body,
        hasHostCapability: Boolean(req.headers['x-cortex-capability']),
        capabilitySession: req.headers['x-cortex-capability-session'] || null,
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.method === 'GET' && req.url === '/api/internal-browser?screenshot=1') {
      res.end(JSON.stringify({ running: true, pages: [{ id: 'page-1', url: 'https://example.com' }], screenshot: `data:image/png;base64,${tinyPng}` }));
      return;
    }
    if (req.method === 'GET') {
      res.end(JSON.stringify({ running: true, pages: [{ id: 'page-1', url: 'https://example.com' }] }));
      return;
    }
    res.end(JSON.stringify({ ok: true, received: body }));
  });
});
await new Promise<void>((resolve) => fakeCortex.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(fakeCortex.address() as AddressInfo).port}`;

try {
  assert.equal(cortexMcpSpawnSpec({ origin, surface: 'builder' }), null, 'Builder must never receive the Cortex host MCP');
  const ordinarySpec = cortexMcpSpawnSpec({ origin, surface: 'cortex' });
  assert.ok(ordinarySpec, 'ordinary Cortex surface should produce an action MCP spec');
  const ordinaryEnv = handoffEnv(ordinarySpec);
  assert.deepEqual(ordinarySpec.env, { ELECTRON_RUN_AS_NODE: '1' },
    'capabilities must travel through the one-use handoff; only the exec-time node switch belongs in provider config env');
  assert.ok(codexCortexMcpArgs(ordinarySpec).includes(`mcp_servers.cortex.env={"ELECTRON_RUN_AS_NODE"="1"}`),
    'Codex must launch the Cortex MCP with ELECTRON_RUN_AS_NODE so a packaged app binary does not boot as a second app');
  assert.equal(validateInternalBrowserCapability(ordinaryEnv.CORTEX_BROWSER_CAPABILITY, origin), true,
    'the real host validator must accept the MCP capability');
  assert.equal(
    validateInternalBrowserCapability(
      ordinaryEnv.CORTEX_BROWSER_CAPABILITY,
      origin.replace('127.0.0.1', 'localhost'),
    ),
    true,
    'loopback hostname aliases must share one canonical capability authority',
  );
  assert.equal(validateInternalBrowserCapability(ordinaryEnv.CORTEX_BROWSER_CAPABILITY, 'http://127.0.0.1:1'), false,
    'browser capabilities must remain bound to the exact loopback port');
  assert.equal(ordinaryEnv.CORTEX_REALTIME_VOICE_SESSION_ID, undefined);
  assert.equal(internalBrowserCapabilitySessionId(ordinaryEnv.CORTEX_BROWSER_CAPABILITY, origin), 'cortex-session');
  assert.equal(internalBrowserCapabilityWorkspaceOwner(ordinaryEnv.CORTEX_BROWSER_CAPABILITY, origin), 'session:cortex-session');
  const codexCollision = handoffEnv(cortexMcpSpawnSpec({
    origin, surface: 'cortex', sessionId: 'shared-id', browserWorkspaceOwner: 'session:codex:shared-id',
  })!);
  const claudeCollision = handoffEnv(cortexMcpSpawnSpec({
    origin, surface: 'cortex', sessionId: 'shared-id', browserWorkspaceOwner: 'session:claude:shared-id',
  })!);
  assert.equal(internalBrowserCapabilitySessionId(codexCollision.CORTEX_BROWSER_CAPABILITY, origin), 'shared-id');
  assert.equal(internalBrowserCapabilitySessionId(claudeCollision.CORTEX_BROWSER_CAPABILITY, origin), 'shared-id');
  assert.equal(internalBrowserCapabilityWorkspaceOwner(codexCollision.CORTEX_BROWSER_CAPABILITY, origin), 'session:codex:shared-id');
  assert.equal(internalBrowserCapabilityWorkspaceOwner(claudeCollision.CORTEX_BROWSER_CAPABILITY, origin), 'session:claude:shared-id');
  assert.notEqual(codexCollision.CORTEX_BROWSER_CAPABILITY, claudeCollision.CORTEX_BROWSER_CAPABILITY,
    'cross-provider sessions with the same provider id must not share Browser authority');
  const draftOwner = 'conversation:draft:codex:fixture';
  const durableOwner = 'session:codex:durable-fixture';
  const draftCapability = mintInternalBrowserCapability('draft-turn', origin, draftOwner);
  adoptInternalBrowserCapabilities('draft-turn', 'durable-fixture');
  assert.equal(internalBrowserCapabilitySessionId(draftCapability, origin), 'durable-fixture',
    'held first-turn host authority must follow durable session adoption');
  assert.equal(internalBrowserCapabilityWorkspaceOwner(draftCapability, origin), draftOwner,
    'Browser authority must remain on the draft workspace through the rest of its first turn');
  const codexArgs = codexCortexMcpArgs(ordinarySpec);
  assert.ok(codexArgs.some((arg) => arg.includes('mcp_servers.cortex.command')));
  assert.equal(codexArgs.join(' ').includes(ordinaryEnv.CORTEX_BROWSER_CAPABILITY), false, 'Codex argv must not contain the bearer');

  await withSpecClient(ordinarySpec, async (client) => {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [
      'browser_act',
      'browser_command',
      'browser_context',
      'browser_navigate',
      'browser_read',
      'browser_status',
      'capability_snapshot',
      'local_llm_cancel_install',
      'local_llm_confirm_install',
      'local_llm_install_status',
      'local_llm_plan_install',
    ]);
    assert.equal(names.includes('voice_audio'), false, 'typed turns must not receive active-call audio controls');

    const status = await client.callTool({ name: 'browser_status', arguments: {} });
    assert.match(textOf(status.content), /example\.com/);

    const screenshot = await client.callTool({ name: 'browser_read', arguments: { kind: 'screenshot' } });
    const image = Array.isArray(screenshot.content)
      ? screenshot.content.find((item: any) => item?.type === 'image') as any
      : null;
    assert.equal(image?.mimeType, 'image/png');
    assert.equal(image?.data, tinyPng);

    await client.callTool({ name: 'browser_navigate', arguments: { action: 'new_page', url: 'https://openai.com' } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'new-page', url: 'https://openai.com' });
    await client.callTool({ name: 'browser_navigate', arguments: { action: 'auth_fallback' } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'auth-fallback' });
    await client.callTool({ name: 'browser_navigate', arguments: { action: 'set_viewport', width: 1440, pageId: 'page-1' } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'set-viewport', width: 1440, pageId: 'page-1' });
    await client.callTool({ name: 'browser_navigate', arguments: { action: 'set_viewport', reset: true } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'set-viewport', reset: true });
    await client.callTool({
      name: 'browser_navigate',
      arguments: { action: 'navigate', url: 'https://example.com/app', settle: { state: 'load', timeoutMs: 3000 } },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'navigate',
      url: 'https://example.com/app',
      settle: { state: 'load', timeoutMs: 3000 },
    });
    await client.callTool({
      name: 'browser_read',
      arguments: { kind: 'elements', text: 'sign in', role: 'button', limit: 40, pageId: 'page-1' },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'query-elements',
      text: 'sign in',
      role: 'button',
      limit: 40,
      pageId: 'page-1',
    });
    await client.callTool({ name: 'browser_read', arguments: { kind: 'page_text', pageId: 'page-1', maxChars: 24000 } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'page-text', maxChars: 24000, pageId: 'page-1' });
    await client.callTool({ name: 'browser_act', arguments: { action: 'type', text: 'hello', x: 20, y: 30 } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'type', text: 'hello', focus: { x: 20, y: 30 } });
    await client.callTool({ name: 'browser_act', arguments: { action: 'press', key: 'Enter', x: 20, y: 30 } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'press', key: 'Enter', focus: { x: 20, y: 30 } });
    await client.callTool({
      name: 'browser_act',
      arguments: { action: 'click', ref: 'e7-3', settle: { selector: '#dashboard', timeoutMs: 2500 } },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'click',
      ref: 'e7-3',
      settle: { selector: '#dashboard', timeoutMs: 2500 },
    });
    await client.callTool({ name: 'browser_act', arguments: { action: 'hover', selector: '.menu', matchIndex: 1 } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'hover', selector: '.menu', matchIndex: 1 });
    await client.callTool({ name: 'browser_act', arguments: { action: 'select_option', ref: 'e7-9', value: 'vn' } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'select-option', ref: 'e7-9', value: 'vn' });
    await client.callTool({
      name: 'browser_act',
      arguments: { action: 'drag', from: { ref: 'e7-4' }, to: { x: 900, y: 320 }, steps: 12 },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'drag',
      from: { ref: 'e7-4' },
      to: { x: 900, y: 320 },
      steps: 12,
    });
    await client.callTool({
      name: 'browser_act',
      arguments: { action: 'wait_for', text: 'Welcome back', absent: true, timeoutMs: 5000 },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'wait-for',
      text: 'Welcome back',
      absent: true,
      timeoutMs: 5000,
    });
    await assert.rejects(
      client.callTool({ name: 'browser_act', arguments: { action: 'click', x: 1, y: 2, ref: 'e1-0' } }),
      /exactly one target|Invalid arguments/i,
      'ambiguous interaction targets must be rejected before transport',
    );
    await assert.rejects(
      client.callTool({ name: 'browser_read', arguments: { kind: 'elements', limit: 150 } }),
      /Invalid arguments|limit/i,
      'element queries must enforce the 100-element cap',
    );
    await assert.rejects(
      client.callTool({ name: 'browser_act', arguments: { action: 'wait_for', selector: '.never', timeoutMs: 30000 } }),
      /Invalid arguments|timeoutMs/i,
      'waits must enforce the 10000ms transport-safe cap',
    );
    await client.callTool({ name: 'browser_command', arguments: { action: 'clear-data', payload: { types: ['cookies'] } } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'clear-data', types: ['cookies'] });
    assert.equal(requests.at(-1)?.capability, ordinaryEnv.CORTEX_BROWSER_CAPABILITY);
    assert.ok(requests.at(-1)?.capability, 'agent browser calls must carry the process-local capability');
    assert.equal(textOf((await client.callTool({ name: 'browser_status', arguments: {} })).content).includes(requests.at(-1)?.capability || ''), false,
      'capability token must not appear in tool output');
    await client.callTool({ name: 'browser_command', arguments: { action: 'extension-list', payload: {} } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'extension-list' });
    await client.callTool({ name: 'browser_command', arguments: { action: 'extension-install-unpacked', payload: { path: '/tmp/example-extension' } } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'extension-install-unpacked', path: '/tmp/example-extension' });
    await client.callTool({ name: 'browser_command', arguments: { action: 'remove-extension', payload: { id: 'example-extension' } } });
    assert.deepEqual(requests.at(-1)?.body, { action: 'remove-extension', id: 'example-extension' });
    await assert.rejects(
      client.callTool({ name: 'browser_command', arguments: { action: 'ai-trader-accounts', payload: {} } }),
      /Invalid arguments|not agent-exposed|action must be one of/i,
      'server-only actions must not be model-callable',
    );

    const plan = await client.callTool({
      name: 'local_llm_plan_install',
      arguments: { model: 'Qwen3.5-27B', runtime: 'lmstudio', activate: false },
    });
    const planPayload = JSON.parse(textOf(plan.content));
    assert.equal(planPayload.action, 'plan');
    assert.equal(planPayload.received.model, 'Qwen3.5-27B');
    assert.equal(planPayload.hasHostCapability, true);
    assert.equal(planPayload.capabilitySession, ordinaryEnv.CORTEX_CAPABILITY_SESSION_ID);

    await client.callTool({
      name: 'local_llm_confirm_install',
      arguments: { planId: 'plan-1', confirmed: true },
    });
    assert.deepEqual(requests.at(-1)?.body, { action: 'confirm', planId: 'plan-1', confirmed: true });
  });

  const startupRestartSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex' });
  assert.ok(startupRestartSpec);
  addHandoffEnv(startupRestartSpec, { CORTEX_MCP_TEST_CRASH_BEFORE_CONNECT: '1' });
  await withSpecClient(startupRestartSpec, async (client) => {
    const snapshot = (await client.callTool({ name: 'capability_snapshot', arguments: {} })).structuredContent as any;
    assert.equal(snapshot?.state, 'ready');
    assert.ok(snapshot?.workerGeneration >= 2, 'the supervisor must recover a worker that dies during MCP startup');
  });

  const circuitSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex' });
  assert.ok(circuitSpec);
  addHandoffEnv(circuitSpec, { CORTEX_MCP_TEST_CRASH_ALL_GENERATIONS: '1' });
  await assert.rejects(
    withSpecClient(circuitSpec, async () => {}),
    /closed|recovery failed|could not be restarted/i,
    'repeated worker crashes must open a bounded circuit instead of restarting forever',
  );

  const restartSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex' });
  assert.ok(restartSpec);
  addHandoffEnv(restartSpec, { CORTEX_MCP_TEST_CRASH_GENERATION_ONE: '1' });
  await withSpecClient(restartSpec, async (client) => {
    await assert.rejects(
      client.callTool({ name: 'capability_snapshot', arguments: {} }),
      /restart|unknown|closed/i,
      'an in-flight call must fail explicitly instead of being replayed when the worker dies',
    );
    let recovered: any = null;
    for (let attempt = 0; attempt < 20 && !recovered; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        recovered = await client.callTool({ name: 'capability_snapshot', arguments: {} });
      } catch { /* The supervisor may still be reinitializing. */ }
    }
    assert.ok(recovered, 'the stable supervisor must make Cortex tools callable again');
    const snapshot = recovered.structuredContent as any;
    assert.equal(snapshot?.state, 'ready');
    assert.equal(snapshot?.supervised, true);
    assert.ok(snapshot?.workerGeneration >= 2, 'the recovered tool call must come from a replacement worker');
    assert.ok(snapshot?.tools?.includes('browser_status'));
    assert.match(textOf((await client.callTool({ name: 'browser_status', arguments: {} })).content), /example\.com/);
  });

  await withClient({
    ...ordinaryEnv,
    CORTEX_BROWSER_DEVTOOLS_ENABLED: '1',
    CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: 'turn-devtools',
    CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT: '/tmp',
  }, async (client) => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of ['browser_devtools_read', 'browser_devtools_evaluate', 'browser_devtools_emulate', 'browser_devtools_profile', 'browser_devtools_form', 'session_handoff', 'session_usage',
      'session_delegate_start', 'session_delegate_wait', 'session_delegate_read', 'session_delegate_cancel',
      'session_settings_read', 'session_settings_set', 'composer_open_file_picker', 'computer_permissions_read', 'computer_permissions_open',
      'mcp_list', 'mcp_add', 'mcp_remove', 'mcp_confirm', 'mcp_cancel']) {
      assert.ok(names.includes(name), `Cortex Browser target is missing ${name}`);
    }
    await client.callTool({ name: 'session_delegate_start', arguments: {
      clientRequestId: 'delegation-fixture-001', tasks: [{ id: 'research', provider: 'claude', prompt: 'Inspect the project.', access: 'read' }],
    } });
    assert.equal(requests.at(-1)?.url, '/api/session-delegation/mcp');
    assert.equal(requests.at(-1)?.turnId, 'turn-devtools');
    assert.deepEqual(requests.at(-1)?.body, { tool: 'session_delegate_start', arguments: {
      clientRequestId: 'delegation-fixture-001', tasks: [{ id: 'research', provider: 'claude', prompt: 'Inspect the project.', access: 'read' }],
    } });
    await client.callTool({ name: 'session_settings_set', arguments: { obsidian: true, ponytailMode: 'lite' } });
    assert.equal(requests.at(-1)?.url, '/api/session-settings/mcp');
    assert.equal(requests.at(-1)?.turnId, 'turn-devtools');
    assert.deepEqual(requests.at(-1)?.body, { tool: 'session_settings_set', arguments: { obsidian: true, ponytailMode: 'lite' } });
    await client.callTool({ name: 'composer_open_file_picker', arguments: { reason: 'Need the invoice PDF.' } });
    assert.deepEqual(requests.at(-1)?.body, { tool: 'composer_open_file_picker', arguments: { reason: 'Need the invoice PDF.' } });
    await client.callTool({ name: 'mcp_add', arguments: { name: 'fixture', transport: 'stdio', command: 'node', args: ['server.mjs'] } });
    assert.equal(requests.at(-1)?.url, '/api/mcp/agent');
    assert.equal(requests.at(-1)?.turnId, 'turn-devtools');
    assert.deepEqual(requests.at(-1)?.body, { tool: 'mcp_add', arguments: { name: 'fixture', transport: 'stdio', command: 'node', args: ['server.mjs'] } });
    await client.callTool({ name: 'session_handoff', arguments: { targetProvider: 'claude', mode: 'fork', prompt: 'Carry over the deployment state.' } });
    assert.equal(requests.at(-1)?.url, '/api/session/handoff');
    assert.equal(requests.at(-1)?.turnId, 'turn-devtools');
    assert.equal(requests.at(-1)?.hostCapability, ordinaryEnv.CORTEX_CAPABILITY);
    assert.deepEqual(requests.at(-1)?.body, { targetProvider: 'claude', mode: 'fork', prompt: 'Carry over the deployment state.' });
    const usageResult = await client.callTool({ name: 'session_usage', arguments: { scope: 'last-message' } });
    assert.equal(requests.at(-1)?.url, '/api/session/usage-self?scope=last-message');
    assert.equal(requests.at(-1)?.turnId, 'turn-devtools');
    assert.equal(requests.at(-1)?.hostCapability, ordinaryEnv.CORTEX_CAPABILITY);
    assert.deepEqual(usageResult.structuredContent, { running: true, pages: [{ id: 'page-1', url: 'https://example.com' }] });
    await client.callTool({ name: 'browser_devtools_read', arguments: { kind: 'metrics', pageId: 'page-1' } });
    assert.deepEqual(requests.at(-1)?.body, {
      kind: 'metrics', pageId: 'page-1', action: 'devtools-read',
      __cortexDevtoolsTurnId: 'turn-devtools', __cortexDevtoolsWorkspaceRoot: '/tmp',
    });
    await client.callTool({
      name: 'browser_devtools_evaluate',
      arguments: { pageId: 'page-1', functionDeclaration: '() => 1', arguments: [] },
    });
    assert.equal(requests.at(-1)?.body.action, 'devtools-evaluate');
    assert.equal(requests.at(-1)?.body.__cortexDevtoolsTurnId, 'turn-devtools');
    await client.callTool({ name: 'browser_devtools_profile', arguments: { pageId: 'page-1', action: 'metrics' } });
    assert.deepEqual(requests.at(-1)?.body, {
      pageId: 'page-1', profileAction: 'metrics', action: 'devtools-profile',
      __cortexDevtoolsTurnId: 'turn-devtools', __cortexDevtoolsWorkspaceRoot: '/tmp',
    });
  });

  await withClient(ordinaryEnv, async (client) => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.equal(names.includes('browser_upload_file'), false, 'upload needs a turn approval authority and workspace');
    assert.equal(names.includes('browser_inject'), false, 'injection needs a turn approval authority');
  });

  const uploadSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex', approvalTurnId: 'turn-upload', workspaceRoot: '/tmp/ws' });
  assert.ok(uploadSpec);
  const uploadEnv = handoffEnv(uploadSpec);
  cleanupHandoff(uploadSpec);
  await withClient(uploadEnv, async (client) => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(names.includes('browser_upload_file'), 'ordinary turns must be able to attach files');
    assert.equal(names.includes('browser_devtools_form'), false, 'upload must not require DevTools mode');
    assert.ok(names.includes('browser_inject'), 'script injection must not require the Chrome DevTools add-on');
    const commandTool = (await client.listTools()).tools.find((tool) => tool.name === 'browser_command') as any;
    const commandActions: string[] = commandTool?.inputSchema?.properties?.action?.enum || [];
    assert.equal(commandActions.some((action) => action.startsWith('inject-')), false,
      'injection must only be reachable through browser_inject, which carries the turn authority');
    await client.callTool({
      name: 'browser_inject',
      arguments: { action: 'run', source: 'return document.title;', pageId: 'page-1' },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'inject-run', source: 'return document.title;', pageId: 'page-1',
      __cortexDevtoolsTurnId: 'turn-upload', __cortexDevtoolsWorkspaceRoot: '/tmp/ws',
    });
    await client.callTool({
      name: 'browser_inject',
      arguments: { action: 'register', source: 'document.body.dataset.cortex = "1";', urlPattern: 'https://*.example.com/*', runAt: 'document-start', ttlMinutes: 30 },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'inject-register', source: 'document.body.dataset.cortex = "1";', urlPattern: 'https://*.example.com/*',
      runAt: 'document-start', ttlMinutes: 30,
      __cortexDevtoolsTurnId: 'turn-upload', __cortexDevtoolsWorkspaceRoot: '/tmp/ws',
    });
    const bridge = { promptTemplate: 'Decide.', responseSchema: { type: 'object', properties: { action: { type: 'string', enum: ['buy', 'hold'] } } }, allowCapture: true };
    await client.callTool({
      name: 'browser_inject',
      arguments: { action: 'register', source: 'await cortex.ask({ vars: {} });', urlPattern: 'https://example.com/*', bridge },
    });
    assert.deepEqual(requests.at(-1)?.body.bridge, bridge, 'the session bridge config reaches the route unchanged');
    assert.equal('__cortexBridgeTarget' in (requests.at(-1)?.body || {}), false, 'the MCP never names the bridge target');
    await client.callTool({ name: 'browser_inject', arguments: { action: 'register_css', css: 'body{outline:1px solid red}', urlPattern: 'https://example.com/*' } });
    assert.equal(requests.at(-1)?.body.action, 'inject-register-css');
    await client.callTool({ name: 'browser_inject', arguments: { action: 'remove', all: true } });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'inject-remove', all: true,
      __cortexDevtoolsTurnId: 'turn-upload', __cortexDevtoolsWorkspaceRoot: '/tmp/ws',
    });
    await assert.rejects(
      client.callTool({ name: 'browser_inject', arguments: { action: 'register', source: 'x', urlPattern: 'https://example.com/*', world: 'page' } }),
      /Invalid arguments|must be one of/i,
      'the schema must refuse unknown execution worlds',
    );
    await client.callTool({
      name: 'browser_upload_file',
      arguments: { selector: 'input[name="gallery"]', files: ['banner.png'], pageId: 'page-1' },
    });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'upload-file', selector: 'input[name="gallery"]', files: ['banner.png'], pageId: 'page-1',
      __cortexDevtoolsTurnId: 'turn-upload', __cortexDevtoolsWorkspaceRoot: '/tmp/ws',
    });
    await client.callTool({ name: 'browser_upload_file', arguments: { ref: 'e3-45', files: ['assets/icon.png'] } });
    assert.deepEqual(requests.at(-1)?.body, {
      action: 'upload-file', ref: 'e3-45', files: ['assets/icon.png'],
      __cortexDevtoolsTurnId: 'turn-upload', __cortexDevtoolsWorkspaceRoot: '/tmp/ws',
    });
  });

  // Evaluate the production executor's context expression rather than inventing
  // a test-only context. A voice turn once passed its approval id to runTurn but
  // omitted it here, so the MCP silently advertised no injection/upload tools.
  const voiceSource = ts.createSourceFile('codex-realtime-session.ts',
    fs.readFileSync(path.join(process.cwd(), 'lib/voice/codex-realtime-session.ts'), 'utf8'),
    ts.ScriptTarget.Latest, true);
  let voiceContextExpression = '';
  function findVoiceContext(node: ts.Node): void {
    if (ts.isPropertyAssignment(node) && node.name.getText(voiceSource) === 'cortexContext'
      && ts.isObjectLiteralExpression(node.initializer)
      && node.initializer.getText(voiceSource).includes('session.browserBaseUrl')) {
      voiceContextExpression = node.initializer.getText(voiceSource);
    }
    ts.forEachChild(node, findVoiceContext);
  }
  findVoiceContext(voiceSource);
  assert.ok(voiceContextExpression, 'find the delegated voice executor context');
  const buildVoiceContext = new Function('session', `return (${voiceContextExpression});`);
  const voiceSession = {
    browserBaseUrl: origin, cortexBuilder: false, sessionId: 'voice-session-1',
    id: 'voice-handle-1', approvalTurnId: 'turn-voice', cwd: process.cwd(),
  };
  const voiceSpec = cortexMcpSpawnSpec(buildVoiceContext(voiceSession));
  assert.ok(voiceSpec);
  assert.equal(cortexMcpSpawnSpec(buildVoiceContext({ ...voiceSession, cortexBuilder: true })), null,
    'Builder voice sessions must retain their separate browser owner');
  const voiceEnv = handoffEnv(voiceSpec);
  cleanupHandoff(voiceSpec);
  await withClient(voiceEnv, async (client) => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(names.includes('voice_audio'));
    assert.ok(names.includes('browser_inject'), 'delegated voice turns must expose approved script injection');
    assert.ok(names.includes('browser_upload_file'), 'delegated voice turns must expose approved workspace uploads');
    assert.equal(names.includes('browser_devtools_evaluate'), false, 'voice injection does not need the DevTools add-on');
    await client.callTool({ name: 'browser_inject', arguments: { action: 'run', source: 'return document.title;' } });
    assert.equal(requests.at(-1)?.body.__cortexDevtoolsTurnId, 'turn-voice');
    assert.equal(requests.at(-1)?.body.__cortexDevtoolsWorkspaceRoot, process.cwd());
    assert.equal(internalBrowserCapabilitySessionId(requests.at(-1)?.capability || '', origin), 'voice-session-1');
    assert.equal(names.some((name) => name.startsWith('local_llm_')), false, 'voice turns must not receive model install tools');
    assert.deepEqual(names.filter((name) => name.startsWith('mcp_')), ['mcp_list'], 'voice turns may list MCP servers, never change them');
    await client.callTool({ name: 'voice_audio', arguments: { action: 'undeafen_output' } });
    assert.equal(requests.at(-1)?.url, '/api/voice/realtime/audio-control');
    assert.deepEqual(requests.at(-1)?.body, { sessionId: 'voice-handle-1', action: 'undeafen_output' });
    await assert.rejects(
      client.callTool({ name: 'voice_audio', arguments: { action: 'unmute_microphone' } }),
      /Invalid arguments|must be one of/i,
      'the MCP schema must make model-originated microphone unmute impossible',
    );
    // Jarvis voice controls the session side chat through the delegated executor turn.
    for (const name of ['side_chat_status', 'side_chat_open', 'side_chat_ask', 'side_chat_interrupt', 'side_chat_stop']) {
      assert.ok(names.includes(name), `delegated voice turns must expose ${name}`);
    }
    // Messenger setup tools (WhatsApp, Telegram, Cortex Reflex, Accountant) reach the host through one scoped route.
    for (const name of ['whatsapp_status', 'whatsapp_set_running', 'whatsapp_auto_reply_set', 'telegram_credentials_set', 'telegram_set_running', 'cortex_reflex_set', 'accountant_company_save', 'accountant_skill_set']) {
      assert.ok(names.includes(name), `turns with approval authority must expose ${name}`);
    }
    await client.callTool({ name: 'whatsapp_set_running', arguments: { running: true } });
    assert.equal(requests.at(-1)?.url, '/api/messenger-tools/mcp');
    assert.deepEqual(requests.at(-1)?.body, { tool: 'whatsapp_set_running', arguments: { running: true } });
    assert.equal(requests.at(-1)?.turnId, 'turn-voice');
    await client.callTool({ name: 'side_chat_ask', arguments: { question: 'what did we change?' } });
    assert.equal(requests.at(-1)?.url, '/api/session-side-chat/mcp');
    assert.deepEqual(requests.at(-1)?.body, { tool: 'side_chat_ask', arguments: { question: 'what did we change?' } });
    assert.equal(requests.at(-1)?.turnId, 'turn-voice');
    assert.equal(internalBrowserCapabilitySessionId(requests.at(-1)?.hostCapability || '', origin), 'voice-session-1');
  });
} finally {
  await new Promise<void>((resolve) => fakeCortex.close(() => resolve()));
}

const browserMainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'internal-browser-main.js'), 'utf8');
assert.match(browserMainSource, /case 'remove-extension':[\s\S]*removeExtension\(/,
  'Electron agent bridge must implement remove-extension');
assert.match(browserMainSource, /case 'toggle-extension':[\s\S]*setExtensionEnabled\(/,
  'Electron agent bridge must implement toggle-extension');
for (const anchor of [
  "case 'inject-run':",
  "case 'inject-register':",
  "case 'inject-register-css':",
  "case 'inject-list':",
  "case 'inject-remove':",
  "String(body?.action || '').startsWith('inject-')",
  'browserInjection.wirePage(page);',
  'browserInjection.onDebuggerAttached(page);',
  'browserInjection.onDebuggerDetached(page);',
]) {
  assert.ok(browserMainSource.includes(anchor), `Electron browser is missing injection anchor: ${anchor}`);
}
const browserRouteSource = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'internal-browser', 'route.ts'), 'utf8');
for (const anchor of ['isMandatoryBrowserInjectionAction(action)', 'assertApprovalStillAwaited(req);', 'injectionBridgeHeaders()', "delete body.__cortexInjectionOwner;"]) {
  assert.ok(browserRouteSource.includes(anchor), `internal-browser route is missing injection anchor: ${anchor}`);
}

const revoked = mintInternalBrowserCapability('revocation-probe', origin);
revokeInternalBrowserCapabilities('revocation-probe');
assert.equal(validateInternalBrowserCapability(revoked, origin), false, 'session deletion must revoke its browser capability');
const reminted = mintInternalBrowserCapability('revocation-probe', origin);
assert.notEqual(reminted, revoked, 'a later turn must receive a fresh token after revocation');
assert.equal(validateInternalBrowserCapability(reminted, origin), true);

console.log('cortex action MCP verification passed');

async function verifyWorkerRequestGenerationIsolation(): Promise<void> {
  const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'fixtures', 'mcp-supervisor-launcher.mjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  const messages: any[] = [];
  let buffer = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim()) messages.push(JSON.parse(line));
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-4_000); });
  const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const waitFor = async (predicate: (message: any) => boolean, from = 0, timeoutMs = 5_000): Promise<any> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = messages.slice(from).find(predicate);
      if (found) return found;
      if (child.exitCode !== null) throw new Error(stderr || `supervisor fixture exited with ${child.exitCode}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`supervisor fixture timed out; stderr=${stderr}`);
  };

  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'verify', version: '1' } } });
    await waitFor((message) => message.id === 1 && message.result);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'crash', arguments: {} } });
    const firstRequest = await waitFor((message) => message.method === 'sampling/createMessage' && message.params?.generation === 1);
    await waitFor((message) => message.id === 2 && message.error?.code === -32098);
    const secondRequest = await waitFor((message) => message.method === 'sampling/createMessage' && message.params?.generation === 2);
    assert.notEqual(secondRequest.id, firstRequest.id, 'worker-originated request IDs must be namespaced by generation');

    const beforeStale = messages.length;
    send({ jsonrpc: '2.0', id: firstRequest.id, result: { token: 'stale' } });
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(messages.slice(beforeStale).some((message) => message.method === 'fixture/received'), false,
      'a late response from a dead worker generation must be dropped');

    send({ jsonrpc: '2.0', id: secondRequest.id, result: { token: 'current' } });
    const received = await waitFor((message) => message.method === 'fixture/received');
    assert.deepEqual(received.params, { generation: 2, token: 'current' });
  } finally {
    child.stdin.end();
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null) resolve();
      else child.once('close', () => resolve());
    });
  }
}

function handoffEnv(spec: NonNullable<ReturnType<typeof cortexMcpSpawnSpec>>): Record<string, string> {
  const payload = JSON.parse(fs.readFileSync(spec.handoffPath, 'utf8')) as { env?: unknown };
  assert(payload.env && typeof payload.env === 'object' && !Array.isArray(payload.env));
  return payload.env as Record<string, string>;
}

function cleanupHandoff(spec: NonNullable<ReturnType<typeof cortexMcpSpawnSpec>>): void {
  try { fs.unlinkSync(spec.handoffPath); } catch { /* launcher/test may already consume it */ }
  try { fs.rmdirSync(path.dirname(spec.handoffPath)); } catch { /* best effort */ }
}

async function withSpecClient(spec: NonNullable<ReturnType<typeof cortexMcpSpawnSpec>>, run: (client: Client) => Promise<void>): Promise<void> {
  const client = new Client({ name: 'cortex-mcp-launcher-verifier', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: spec.nodeBin,
    args: spec.args,
    env: { ...process.env, ...spec.env } as Record<string, string>,
  });
  try {
    await client.connect(transport);
    assert.equal(fs.existsSync(spec.handoffPath), false, 'launcher must consume and unlink the capability handoff before serving MCP');
    await run(client);
  } finally {
    await client.close().catch(() => {});
    cleanupHandoff(spec);
  }
}

function addHandoffEnv(
  spec: NonNullable<ReturnType<typeof cortexMcpSpawnSpec>>,
  extra: Record<string, string>,
): void {
  const payload = JSON.parse(fs.readFileSync(spec.handoffPath, 'utf8')) as { env: Record<string, string> };
  payload.env = { ...payload.env, ...extra };
  fs.writeFileSync(spec.handoffPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
}

async function withClient(env: Record<string, string>, run: (client: Client) => Promise<void>): Promise<void> {
  const client = new Client({ name: 'cortex-mcp-verifier', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(process.cwd(), 'scripts', 'cortex-mcp', 'server.mjs')],
    env: { ...process.env, ...env } as Record<string, string>,
  });
  try {
    await client.connect(transport);
    await run(client);
  } finally {
    await client.close().catch(() => {});
  }
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content.find((item: any) => item?.type === 'text')?.text || '';
}
