// Hermetic checks for the Next/MCP side of pointer context.
//   bun scripts/verify-pointer-context.ts
import assert from 'node:assert/strict';
import {
  PointerContextHostError, pointerContextBridgeUrl, presentPointerContext, requestElectronPointerContext,
  type ElectronPointerContext,
} from '../lib/pointer-context/host';
import { isPointerContextMode, normalizePointerContextMode, pointerContextEnabled } from '../lib/pointer-context/settings';
import { cortexBuilderSystemPrompt } from '../lib/cortex-builder-mcp';
import { CORTEX_BUILDER_TARGET } from '../lib/cortex-develop-source';
import { POINTER_CONTEXT_TOOLS, callPointerContextTool } from './cortex-mcp/pointer-context-tools.mjs';

const ENV = {
  ELECTRON_COMPUTER_CONTROL_URL: 'http://127.0.0.1:45123/api/computer-control',
  ELECTRON_COMPUTER_CONTROL_TOKEN: 'token-123',
} as unknown as NodeJS.ProcessEnv;

const context: ElectronPointerContext = {
  ok: true, source: 'enter', ageMs: 900, cursorMovedSinceMark: false, windowMovedOrResized: false, occludedAtPoint: false,
  point: { x: 10, y: 20 }, warnings: [],
  app: { pid: 4242, name: 'Electron', bundleId: 'com.github.Electron', executable: '/x/Electron', bundlePath: '/x', isOwnProcess: false },
  window: { windowId: 7, title: 'Cortex', ownerName: 'Electron', bounds: { x: 0, y: 0, width: 800, height: 600 } },
  element: { role: 'AXButton', title: 'Local CLI' }, elementComplete: true, cropRect: null,
  images: [
    { kind: 'crop', mimeType: 'image/png', data: 'AAAA', width: 10, height: 10, point: { x: 5, y: 5 } },
    { kind: 'window', mimeType: 'image/jpeg', data: 'BBBB', width: 10, height: 10, point: { x: 5, y: 5 } },
  ],
};

async function main() {
  // Settings: "auto" follows Builder.
  // On by default in every session; only an explicit "off" disables it.
  assert.equal(pointerContextEnabled('auto'), true);
  assert.equal(pointerContextEnabled('on'), true);
  assert.equal(pointerContextEnabled('off'), false);
  assert.equal(normalizePointerContextMode('bogus'), 'auto');
  assert.equal(isPointerContextMode('on'), true);
  assert.equal(isPointerContextMode(true), false);

  // Bridge URL: only the exact loopback computer-control endpoint is accepted.
  assert.equal(pointerContextBridgeUrl(ENV), 'http://127.0.0.1:45123/api/pointer-context');
  assert.equal(pointerContextBridgeUrl({ ELECTRON_COMPUTER_CONTROL_URL: 'http://evil.test/api/computer-control' } as never), null);
  await assert.rejects(requestElectronPointerContext({ turnStartedAt: 1, fresh: false, includeWindowImage: true }, { env: {} as never }),
    (error: unknown) => error instanceof PointerContextHostError && error.code === 'desktop_required');

  // The bridge call carries the bearer token and the turn start.
  let seen: { url: string; init: RequestInit } | null = null;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify(context), { status: 200 });
  }) as unknown as typeof fetch;
  const ok = await requestElectronPointerContext({ turnStartedAt: 123, fresh: true, includeWindowImage: false }, { env: ENV, fetchImpl });
  assert.equal(ok.app.pid, 4242);
  assert.equal(seen!.url, 'http://127.0.0.1:45123/api/pointer-context');
  assert.equal((seen!.init.headers as Record<string, string>).authorization, 'Bearer token-123');
  assert.deepEqual(JSON.parse(String(seen!.init.body)), { turnStartedAt: 123, fresh: true, includeWindowImage: false });

  const failing = (async () => new Response(JSON.stringify({ ok: false, code: 'no_mark', error: 'none' }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(requestElectronPointerContext({ turnStartedAt: 1, fresh: false, includeWindowImage: true }, { env: ENV, fetchImpl: failing }),
    (error: unknown) => error instanceof PointerContextHostError && error.code === 'no_mark' && error.status === 200);
  const down = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
  await assert.rejects(requestElectronPointerContext({ turnStartedAt: 1, fresh: false, includeWindowImage: true }, { env: ENV, fetchImpl: down }),
    (error: unknown) => error instanceof PointerContextHostError && error.code === 'desktop_unavailable');

  // Identity: the Builder dev run is Cortex even though it is a plain Electron bundle.
  const target = { id: 'cortex', displayName: 'Cortex', workspace: '/Users/x/CortexDev/Cortex-AI' };
  const dev = presentPointerContext(context, { ownBundleIds: ['com.local.cortex'], developRunOwnsPid: (pid) => pid === 4242, builderTarget: target });
  assert.equal(dev.app.isBuilderDevRun, true);
  assert.equal(dev.app.isCortex, true);
  assert.deepEqual(dev.app.builderTarget, { id: 'cortex', name: 'Cortex', workspace: target.workspace });
  assert.deepEqual(dev.images.map((image) => image.kind), ['crop'], 'only PNG images pass');
  assert.equal('pid' in dev.app, false, 'pids are not handed to the model');
  const other = presentPointerContext({ ...context, app: { ...context.app, bundleId: 'com.apple.finder' } },
    { ownBundleIds: ['com.local.cortex'], developRunOwnsPid: () => false, builderTarget: target });
  assert.equal(other.app.isCortex, false);
  assert.equal(other.app.isBuilderDevRun, false);
  assert.equal('builderTarget' in other.app, false);
  const installed = presentPointerContext({ ...context, app: { ...context.app, bundleId: 'com.local.cortex' } },
    { ownBundleIds: ['com.local.cortex'], developRunOwnsPid: () => false, builderTarget: null });
  assert.equal(installed.app.isCortex, true);
  assert.equal(installed.app.isBuilderDevRun, false);

  // MCP tool: contract, headers, image content, and error hints.
  assert.equal(POINTER_CONTEXT_TOOLS.length, 1);
  assert.equal(POINTER_CONTEXT_TOOLS[0].name, 'pointer_context');
  assert.equal(POINTER_CONTEXT_TOOLS[0].annotations.readOnlyHint, true);
  const calls: Array<{ path: string; init: { headers: Record<string, string>; body: string }; timeout: number }> = [];
  const request = async (path: string, init: { headers: Record<string, string>; body: string }, timeout: number) => {
    calls.push({ path, init, timeout });
    return { ...dev };
  };
  const result = await callPointerContextTool('pointer_context', { fresh: true, extra: 1 }, { request, capability: 'cap', turnId: 'turn' });
  assert.equal(calls[0].path, '/api/pointer-context');
  assert.equal(calls[0].init.headers['X-Cortex-Turn-Id'], 'turn');
  assert.equal(calls[0].init.headers['X-Cortex-Capability'], 'cap');
  assert.deepEqual(JSON.parse(calls[0].init.body), { fresh: true }, 'unknown arguments are dropped');
  assert.ok(calls[0].timeout >= 20_000, 'room for the Chromium accessibility warm-up');
  assert.deepEqual(result.content.map((part: { type: string }) => part.type), ['text', 'text', 'image']);
  assert.equal(result.structuredContent.images, undefined, 'images are content, not JSON');
  const refused = await callPointerContextTool('pointer_context', {}, {
    request: async () => ({ ok: false, code: 'no_mark', error: 'none' }), capability: 'cap', turnId: 'turn',
  });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /nextStep/);
  await assert.rejects(callPointerContextTool('pointer_context', {}, { request, capability: '', turnId: 'turn' }));

  // Builder turns have no cortex MCP: cortex_builder serves the same tool and returns image parts.
  const { spawn } = await import('node:child_process');
  const http = await import('node:http');
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      assert.equal(req.url, '/api/builder/pointer-context');
      assert.equal(req.headers['x-cortex-builder-token'], 'b'.repeat(40));
      assert.deepEqual(JSON.parse(raw), { fresh: true });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(dev));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const child = spawn(process.execPath, ['scripts/cortex-builder-mcp/server.mjs'], {
    env: { ...process.env, CORTEX_BUILDER_BRIDGE_URL: `http://127.0.0.1:${port}`, CORTEX_BUILDER_BRIDGE_TOKEN: 'b'.repeat(40) },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const replies = new Map<number, any>();
  let buffer = '';
  child.stdout!.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      if (line.trim()) { const msg = JSON.parse(line); if (msg.id) replies.set(msg.id, msg); }
    }
  });
  const rpc = async (id: number, method: string, params: unknown) => {
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (let i = 0; i < 200 && !replies.has(id); i++) await new Promise((r) => setTimeout(r, 25));
    return replies.get(id);
  };
  try {
    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify', version: '1' } });
    const list = await rpc(2, 'tools/list', {});
    assert.ok(list.result.tools.some((tool: { name: string }) => tool.name === 'pointer_context'), 'cortex_builder lists pointer_context');
    const call = await rpc(3, 'tools/call', { name: 'pointer_context', arguments: { fresh: true } });
    assert.deepEqual(call.result.content.map((part: { type: string }) => part.type), ['text', 'text', 'image']);
    const rejected = await rpc(4, 'tools/call', { name: 'pointer_context', arguments: { other: 1 } });
    assert.equal(rejected.result.isError, true);
  } finally {
    child.kill();
    server.close();
  }

  // Builder prompt teaches the pointing flow.
  const prompt = cortexBuilderSystemPrompt(CORTEX_BUILDER_TARGET);
  assert.match(prompt, /cortex_builder tool pointer_context/);
  assert.match(prompt, /fresh:true/);
  assert.match(prompt, /isBuilderDevRun/);

  console.log('Pointer context Next/MCP checks passed.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
