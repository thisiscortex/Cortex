import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Chat/voice → cortex-context MCP → Next /api/settings/notifications → Electron
// main's loopback bridge → the preferences controller, end to end.

const require = createRequire(import.meta.url);
const { startNotificationSettingsBridge } = require('../electron/notification-settings-bridge-main.js');
const { applyPreferencesPatch, defaultPreferences, normalizeTaskNotificationPreferences } = require('../electron/task-notification-preferences-main.js');

let preferences = defaultPreferences();
const previews: unknown[] = [];
const imports: unknown[] = [];
const bridge = await startNotificationSettingsBridge({
  app: { once() {} },
  env: {},
  getPreferences: () => structuredClone(preferences),
  updatePreferences: (patch: unknown) => {
    preferences = normalizeTaskNotificationPreferences(applyPreferencesPatch(preferences, patch));
    return structuredClone(preferences);
  },
  importSound: (input: { path?: string; name?: string }) => {
    imports.push(input);
    if (input.path !== '/tmp/ding.wav') throw Object.assign(new Error('No file at ' + input.path + '.'), { code: 'TASK_NOTIFICATION_PREFERENCES_INVALID' });
    preferences = { ...preferences, sound: { ...preferences.sound, id: `custom:${'a'.repeat(32)}` }, customSound: { fileId: 'a'.repeat(32), displayName: input.name ?? 'ding.wav' } };
    return structuredClone(preferences);
  },
  preview: (input: unknown) => { previews.push(input); return { shown: true, placement: preferences.placement }; },
});

const denied = await fetch(`${bridge.url}/preferences`, { headers: { authorization: 'Bearer wrong' } });
assert.equal(denied.status, 403, 'the bridge refuses a wrong token');

const routes = await import('../app/api/settings/notifications/route');
const previewRoute = await import('../app/api/settings/notifications/preview/route');
const soundRoute = await import('../app/api/settings/notifications/sound/route');

delete process.env.ELECTRON_NOTIFICATION_SETTINGS_URL;
delete process.env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN;
assert.equal((await routes.GET()).status, 503, 'outside the desktop app the route says so');
process.env.ELECTRON_NOTIFICATION_SETTINGS_URL = bridge.url;
process.env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN = bridge.token;

const plain = await routes.PATCH(new Request('http://localhost/api/settings/notifications', {
  method: 'PATCH', headers: { 'content-type': 'text/plain' }, body: '{"placement":"top-left"}',
}));
assert.equal(plain.status, 415, 'a non-JSON change is refused (no CORS-free writes)');
const plainPreview = await previewRoute.POST(new Request('http://localhost/api/settings/notifications/preview', {
  method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}',
}));
assert.equal(plainPreview.status, 415, 'a non-JSON preview is refused');

// Stand-in for the Next server the MCP talks to.
const next = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const request = new Request(`http://127.0.0.1${req.url}`, {
    method: req.method,
    headers: req.headers as Record<string, string>,
    ...(req.method === 'GET' ? {} : { body: Buffer.concat(chunks) }),
  });
  const handler = req.url === '/api/settings/notifications'
    ? (req.method === 'GET' ? () => routes.GET() : req.method === 'PATCH' ? () => routes.PATCH(request) : null)
    : req.url === '/api/settings/notifications/preview' && req.method === 'POST' ? () => previewRoute.POST(request)
      : req.url === '/api/settings/notifications/sound' && req.method === 'POST' ? () => soundRoute.POST(request) : null;
  const response = handler ? await handler() : new Response('{"error":"not found"}', { status: 404 });
  res.writeHead(response.status, { 'content-type': 'application/json' });
  res.end(await response.text());
});
await new Promise<void>((resolve) => next.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(next.address() as AddressInfo).port}`;

async function withClient(surface: 'cortex' | 'builder', run: (client: Client) => Promise<void>) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve('scripts/cortex-context-mcp/server.mjs')],
    env: { ...process.env, CORTEX_CAPABILITY_ORIGIN: origin, CORTEX_CAPABILITY_SURFACE: surface } as Record<string, string>,
  });
  const client = new Client({ name: 'verify-notification-settings-mcp', version: '1.0.0' });
  await client.connect(transport);
  try { await run(client); } finally { await client.close(); }
}

const text = (result: unknown) => ((result as { content: Array<{ text: string }> }).content[0].text);

try {
  await withClient('cortex', async (client) => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of ['notification_settings_get', 'notification_settings_update', 'notification_sound_import', 'notification_preview']) {
      assert(names.includes(name), `${name} is offered on the Cortex surface`);
    }

    // Codex asks approval for tools whose annotations are missing, and refuses them outright in Full access.
    for (const tool of (await client.listTools()).tools.filter((item) => item.name.startsWith('notification_'))) {
      assert.equal(tool.annotations?.destructiveHint, false, `${tool.name} must be marked non-destructive`);
      assert.equal(tool.annotations?.openWorldHint, false, `${tool.name} must be marked local-only`);
    }
    assert.equal((await client.listTools()).tools.find((item) => item.name === 'notification_settings_get')?.annotations?.readOnlyHint, true);

    const current = JSON.parse(text(await client.callTool({ name: 'notification_settings_get', arguments: {} })));
    assert.equal(current.placement, 'auto');
    assert.equal(current.sound, 'chime', 'sounds are named the way people say them');

    const updated = await client.callTool({ name: 'notification_settings_update', arguments: { placement: 'top-left', sound: 'bell', volume: 0.5, kinds: { app_alert: true } } });
    assert.equal(updated.isError, undefined, text(updated));
    const after = JSON.parse(text(updated));
    assert.deepEqual([after.placement, after.sound, after.volume], ['top-left', 'bell', 0.5]);
    assert.equal(preferences.placement, 'top-left', 'the change reached Electron main');
    assert.equal(preferences.sound.id, 'builtin:bell');

    const bad = await client.callTool({ name: 'notification_settings_update', arguments: { volume: 3 } });
    assert.equal(bad.isError, true);
    assert.match(text(bad), /volume must be between 0 and 1/, 'the model sees why a change was refused');
    assert.equal(preferences.sound.volume, 0.5, 'a refused change leaves the settings alone');

    const noCustom = await client.callTool({ name: 'notification_settings_update', arguments: { sound: 'custom' } });
    assert.match(text(noCustom), /Settings > Notifications/, 'importing a sound file is sent to Settings');

    const imported = await client.callTool({ name: 'notification_sound_import', arguments: { path: '/tmp/ding.wav', name: 'Ding' } });
    assert.equal(imported.isError, undefined, text(imported));
    assert.deepEqual([JSON.parse(text(imported)).sound, JSON.parse(text(imported)).customSound], ['custom', 'Ding'], 'the model sees the imported sound by name, never its file id');
    const missing = await client.callTool({ name: 'notification_sound_import', arguments: { path: '/tmp/nope.wav' } });
    assert.match(text(missing), /No file at \/tmp\/nope\.wav/);

    const preview = JSON.parse(text(await client.callTool({ name: 'notification_preview', arguments: { title: 'Test', body: 'Line 1\nLine 2' } })));
    assert.equal(preview.shown, true);
    assert.deepEqual(previews.at(-1), { title: 'Test', body: 'Line 1\nLine 2' });
  });

  await withClient('builder', async (client) => {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert(!names.some((name) => name.startsWith('notification_')), 'the builder surface cannot change the user\'s notifications');
  });
} finally {
  next.close();
  bridge.close();
}

console.log('notification settings MCP: ok');
