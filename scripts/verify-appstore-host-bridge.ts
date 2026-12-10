import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

// Unix domain socket paths are capped near 104 bytes on macOS, and the default
// temp dir there is already deep. Bind under a short root so this script tests
// the bridge rather than the platform's path limit.
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cxhb-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejectsWith(body: () => Promise<unknown>, code: string, label: string): Promise<void> {
  try {
    await body();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(actual === code, `${label}: expected code "${code}", got "${actual}" (${(error as Error).message})`);
    return;
  }
  throw new Error(`${label}: expected a rejection, but the call succeeded.`);
}

/** Talk to the socket directly, so the transport-level guards can be probed. */
function raw(
  socketPath: string,
  options: { method?: string; urlPath?: string; token?: string; body?: string },
): Promise<{ status: number; code: string | null }> {
  return new Promise((resolve, reject) => {
    const payload = options.body ?? JSON.stringify({ method: 'settings.list', params: {} });
    const request = http.request(
      {
        socketPath,
        path: options.urlPath ?? '/v1/call',
        method: options.method ?? 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          ...(options.token === undefined ? {} : { 'x-cortex-host-token': options.token }),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          let code: string | null = null;
          try {
            code = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.error?.code ?? null;
          } catch { /* transport-level responses may not be JSON */ }
          resolve({ status: response.statusCode ?? 0, code });
        });
      },
    );
    request.on('error', reject);
    request.end(payload);
  });
}

async function main(): Promise<void> {
  const { startHostBridge } = await import('../lib/appstore/host-bridge/server');
  const { HostCallError, HOST_METHODS } = await import('../lib/appstore/host-bridge/capabilities');
  const { appBrowserHandlers } = await import('../lib/appstore/host-bridge/browser');
  const { enqueueTurnCompleted } = await import('../lib/appstore/host-bridge/events');
  const { appPaths } = await import('../lib/appstore/paths');
  const sdk = await import('../packages/app-sdk/index.mjs');
  const browserSdk = await import('../packages/app-sdk/browser.mjs');

  // -------------------------------------------------------------------------
  // Standalone: no host env means no host. This is the contract that keeps an
  // App Store app runnable on its own, so it is checked first.
  // -------------------------------------------------------------------------
  for (const key of ['CORTEX_HOST_ENDPOINT', 'CORTEX_HOST_TOKEN', 'CORTEX_APP_ID']) {
    delete process.env[key];
  }
  assert(await sdk.connectHost() === null, 'connectHost() must return null with no host environment.');
  assert(browserSdk.connectHost() === null, 'The browser SDK must return null outside a Cortex app window.');

  // -------------------------------------------------------------------------
  // A fully-permissioned app reaches all five namespaces.
  // -------------------------------------------------------------------------
  const calls: string[] = [];
  const bridge = await startHostBridge({
    appId: 'openbot',
    permissions: [
      'settings:read',
      'settings:write',
      'llm:invoke',
      'session:write',
      'approvals:request',
      'notify',
      'events:read',
      'models:ensure',
      'models:ollama',
      'errors:report',
    ],
    handlers: {
      // Subsystem bindings are injected; these stand in for the provider
      // runners and session state the engine will pass in at P3.
      'llm.complete': (params) => { calls.push('llm.complete'); return { text: `echo:${params.prompt}` }; },
      'session.startTurn': () => { calls.push('session.startTurn'); return { turnId: 't1' }; },
      'approvals.request': () => { calls.push('approvals.request'); return { decision: 'pending' }; },
      notify: () => { calls.push('notify'); return { delivered: true }; },
    },
  });

  Object.assign(process.env, bridge.env);
  const host = await sdk.connectHost();
  assert(host, 'connectHost() must connect when the host environment is present.');
  assert(host.appId === 'openbot', 'The SDK reports the app id Cortex minted the grant for.');

  // settings.* are backed by real disk state, not an injected stub.
  await host.settings.set('modelKey', 'sk-test');
  assert(await host.settings.get('modelKey') === 'sk-test', 'A setting round-trips through the bridge.');
  assert(await host.settings.has('modelKey'), 'A written setting reports present.');
  assert((await host.settings.list()).modelKey === 'sk-test', 'settings.list returns the app\'s own settings.');
  await host.settings.set('modelKey', null);
  assert(!(await host.settings.has('modelKey')), 'Setting a key to null removes it.');

  assert(
    fs.existsSync(appPaths('openbot').settingsFile),
    'Settings persist to the Cortex-owned file, not into the app\'s data dir.',
  );

  const completion = await host.llm.complete({ prompt: 'hi' }) as { text: string };
  assert(completion.text === 'echo:hi', 'llm.complete reaches its handler with params intact.');
  await host.session.startTurn({ text: 'go' });
  await host.approvals.request({ action: 'takeover' });
  await host.notify({ title: 'Ready' });
  await host.call('errors.report', { code: 'mcp_runtime_failed', provider: 'codex' });
  const { currentAppRecord } = await import('../lib/self-debug/feature-store');
  const reportRecord = currentAppRecord('openbot');
  assert(reportRecord?.state === 'failed' && reportRecord.timeline.some((stage) => stage.facts.source === 'app_mcp'),
    'errors.report must create bounded app MCP self-debug evidence.');
  assert(
    calls.join(',') === 'llm.complete,session.startTurn,approvals.request,notify',
    `All five namespaces must route. Saw: ${calls.join(',') || '(none)'}`,
  );
  await rejectsWith(
    () => host.models.ensure('missing'),
    'model_not_declared',
    'models.ensure may only name a manifest-declared model',
  );
  await rejectsWith(
    () => host.ollama.release('00000000-0000-4000-8000-000000000000'),
    'ollama_lease_not_found',
    'an app cannot release an Ollama lease it does not hold',
  );

  const queued = enqueueTurnCompleted('openbot', '/tmp/project-a');
  const batch = await host.events.next({ timeoutMs: 0 }) as {
    events: Array<Record<string, unknown>>; cursor: string | null; reset: boolean;
  };
  assert(batch.events.length === 1 && batch.cursor === queued.id && !batch.reset, 'events.next reads a queued event and advances its cursor.');
  assert(
    Object.keys(batch.events[0]!).sort().join(',') === 'cwd,id,occurredAt,type',
    'turn.completed must not expose prompt, transcript, provider or session identity.',
  );
  const empty = await host.events.next({ after: batch.cursor!, timeoutMs: 5 }) as { events: unknown[]; reset: boolean };
  assert(empty.events.length === 0 && !empty.reset, 'events.next long-poll times out with an empty batch.');

  for (let index = 0; index < 129; index += 1) enqueueTurnCompleted('openbot', `/tmp/project-${index + 10}`);
  const reset = await host.events.next({ after: queued.id, timeoutMs: 0 }) as { events: unknown[]; reset: boolean };
  assert(reset.reset && reset.events.length === 128, 'A cursor older than the bounded queue receives reset=true and the retained queue.');

  // -------------------------------------------------------------------------
  // Transport guards.
  // -------------------------------------------------------------------------
  const socketPath = bridge.grant.endpoint;
  assert((await raw(socketPath, { token: 'wrong' })).status === 401, 'A wrong token is rejected.');
  assert((await raw(socketPath, {})).status === 401, 'A missing token is rejected.');
  assert(
    (await raw(socketPath, { token: bridge.grant.token, method: 'GET' })).status === 405,
    'Only POST is accepted.',
  );
  assert(
    (await raw(socketPath, { token: bridge.grant.token, urlPath: '/v1/anything' })).status === 404,
    'Only the call endpoint exists.',
  );
  assert(
    (await raw(socketPath, { token: bridge.grant.token, body: '{ not json' })).code === 'invalid_json',
    'A malformed body is refused before dispatch.',
  );
  assert(
    (await raw(socketPath, {
      token: bridge.grant.token,
      body: JSON.stringify({ method: 'settings.destroyEverything' }),
    })).status === 404,
    'An unknown method does not exist.',
  );

  if (process.platform !== 'win32') {
    assert(
      (fs.statSync(socketPath).mode & 0o777) === 0o600,
      'The socket must be owner-only.',
    );
  }

  await bridge.close();
  assert(!fs.existsSync(socketPath), 'Closing the bridge removes its socket.');

  // -------------------------------------------------------------------------
  // Default-deny: a permission the manifest did not declare is refused, and the
  // refusal does not depend on whether the method is wired up.
  // -------------------------------------------------------------------------
  const limited = await startHostBridge({
    appId: 'gitnexus',
    permissions: ['settings:read'],
    handlers: {
      'llm.complete': () => ({ text: 'should never run' }),
      notify: () => { throw new Error('should never run'); },
    },
  });
  Object.assign(process.env, limited.env);
  const limitedHost = await sdk.connectHost();
  assert(limitedHost, 'The limited app connects.');

  await rejectsWith(() => limitedHost.settings.set('k', 'v'), 'permission_denied', 'settings.set without settings:write');
  await rejectsWith(() => limitedHost.llm.complete({ prompt: 'x' }), 'permission_denied', 'llm.complete without llm:invoke');
  await rejectsWith(() => limitedHost.notify({ title: 'x' }), 'permission_denied', 'notify without notify');
  await rejectsWith(() => limitedHost.models.ensure('anything'), 'permission_denied', 'models.ensure without models:ensure');
  await rejectsWith(
    () => limitedHost.session.startTurn({ text: 'x' }),
    'permission_denied',
    'an unbound method the app also lacks permission for must report the permission, not the binding',
  );

  // The one permission it does hold still works.
  assert(
    Object.keys(await limitedHost.settings.list()).length === 0,
    'A read-only app reads its own (empty) settings.',
  );

  // Isolation: the grant, not the request, decides whose settings these are.
  assert(
    !('modelKey' in await limitedHost.settings.list()),
    'One app must never see another app\'s settings.',
  );

  await limited.close();

  // -------------------------------------------------------------------------
  // An unbound method the app IS permitted for reports the binding, and a
  // handler failure never leaks host internals.
  // -------------------------------------------------------------------------
  const partial = await startHostBridge({
    appId: 'crucix',
    permissions: ['session:write', 'notify', 'approvals:request'],
    handlers: {
      notify: () => { throw new HostCallError('Notifications are muted.', 'muted', 409); },
      'approvals.request': () => { throw new Error('/Users/secret/path leaked'); },
    },
  });
  Object.assign(process.env, partial.env);
  const partialHost = await sdk.connectHost();
  assert(partialHost, 'The partially-bound app connects.');

  // API 1.12 binds session.startTurn by default; it refuses anything that is
  // not a Cortex-minted session binding for this app.
  await rejectsWith(
    () => partialHost.session.startTurn({ text: 'x' }),
    'session_binding_invalid',
    'session.startTurn without a session binding',
  );
  await rejectsWith(() => partialHost.notify({ title: 'x' }), 'muted', 'a handler raising a typed error');
  {
    // API 1.13 binds notify by default: without a session binding it refuses.
    const bound = await startHostBridge({ appId: 'notifier', permissions: ['notify'] });
    const saved = { ...partial.env };
    Object.assign(process.env, bound.env);
    const boundHost = await sdk.connectHost();
    await rejectsWith(() => boundHost!.notify({ title: 'x' }), 'session_binding_invalid', 'notify without a session binding');
    await bound.close();
    // A permitted method with no handler still fails clearly.
    const unbound = await startHostBridge({ appId: 'unbound', permissions: ['notify'], handlers: { notify: undefined } });
    Object.assign(process.env, unbound.env);
    const unboundHost = await sdk.connectHost();
    await rejectsWith(() => unboundHost!.notify({ title: 'x' }), 'host_function_unavailable', 'a permitted but unbound method');
    await unbound.close();
    Object.assign(process.env, saved);
  }
  try {
    await partialHost.approvals.request({ action: 'x' });
    throw new Error('An untyped handler error must not resolve.');
  } catch (error) {
    const message = (error as Error).message;
    assert((error as { code?: string }).code === 'host_error', 'An untyped handler error is masked.');
    assert(!message.includes('/Users/secret'), 'A handler error must not leak host internals to the app.');
  }

  await partial.close();

  // API 1.9: the app gets a scoped host call, never the Electron bridge URL,
  // token, cookies or raw debugger. Web-only hosts fail clearly.
  delete process.env.ELECTRON_INTERNAL_BROWSER_URL;
  delete process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  const browser = await startHostBridge({
    appId: 'browser-fixture',
    permissions: ['browser:background'],
    handlers: appBrowserHandlers(),
  });
  Object.assign(process.env, browser.env);
  const browserHost = await sdk.connectHost();
  assert(browserHost, 'The background-browser fixture connects.');
  await rejectsWith(
    () => browserHost.call('browser.backgroundClick', { sessionKey: 'search', buttonText: 'Open', expectedUrl: 'https://example.org/' }),
    'permission_denied',
    'read-only browser grants cannot interact',
  );
  await rejectsWith(
    () => browserHost.call('browser.background', { operation: 'read', sessionKey: 'search' }),
    'host_browser_unavailable',
    'the background browser outside Electron',
  );
  await browser.close();

  // API 1.8 added file previews deliberately WITHOUT an app-facing entry point.
  // A `filePreview.open`-shaped host method would be a filesystem read oracle —
  // probe a path, read the error code — and a way to make core hand one app's
  // documents to another. Cortex's own transcript is the only caller, over an
  // IPC channel that asserts the main renderer is the sender.
  const hostMethodNames = Object.keys(HOST_METHODS);
  // API 1.11 added `browser.siteBridge` (15th): it runs only the app's own
  // signed page script, in a user tab of the manifest's one declared origin —
  // see scripts/verify-appstore-site-bridge.ts for that boundary.
  assert(
    HOST_METHODS['browser.siteBridge']?.permission === 'browser:site-bridge',
    'browser.siteBridge must stay behind its own browser:site-bridge permission.',
  );
  // API 1.12 added `program.status` (16th): a heartbeat the user sees as an
  // indicator; it carries status text only and reaches nothing in Cortex.
  assert(
    HOST_METHODS['program.status']?.permission === 'program:status',
    'program.status must stay behind its own program:status permission.',
  );
  assert(
    hostMethodNames.length === 20,
    `The host function table has ${hostMethodNames.length} methods, not 20. Adding one is a `
    + 'reviewed widening of the app-facing security boundary, not an incidental change.',
  );
  assert(HOST_METHODS['errors.report']?.permission === 'errors:report',
    'errors.report must stay behind its dedicated permission.');
  // API 1.23 added `gmailAutoReply.status` / `.control` / `.threads` (18th–20th): the
  // first-party Gmail Auto-Reply add-on's control channel over a host-owned
  // worker. Gated twice — the permission, and the one app id it serves.
  assert(
    HOST_METHODS['gmailAutoReply.status']?.permission === 'gmail:auto-reply'
      && HOST_METHODS['gmailAutoReply.control']?.permission === 'gmail:auto-reply'
      && HOST_METHODS['gmailAutoReply.threads']?.permission === 'gmail:auto-reply',
    'gmailAutoReply.* must stay behind the gmail:auto-reply permission.',
  );
  {
    const impostor = await startHostBridge({ appId: 'openbot', permissions: ['gmail:auto-reply'] });
    try {
      const response = await new Promise<{ status: number; body: { ok: boolean; error?: { code?: string } } }>((resolve, reject) => {
        const payload = JSON.stringify({ method: 'gmailAutoReply.status', params: {} });
        const socketPath = impostor.env.CORTEX_HOST_ENDPOINT.replace(/^(unix|npipe):/, '');
        const request = http.request({ socketPath, path: '/v1/call', method: 'POST', headers: {
          'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
          'x-cortex-host-token': impostor.env.CORTEX_HOST_TOKEN,
        } }, (reply) => {
          const chunks: Buffer[] = [];
          reply.on('data', (chunk) => chunks.push(chunk));
          reply.on('end', () => resolve({ status: reply.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
        });
        request.on('error', reject);
        request.end(payload);
      });
      assert(response.status === 403 && response.body.error?.code === 'forbidden',
        'gmailAutoReply.* must refuse an app other than gmail-auto-reply even when it declares the permission.');
    } finally {
      await impostor.close();
    }
  }
  assert(
    !hostMethodNames.some((name) => /file|preview/i.test(name)),
    'No host method may expose file previews to apps: that is a read oracle over the user\'s home directory.',
  );

  // Next may load these modules once per route bundle. Every copy must see
  // the same grants and bridges: a copy that started its own bridge minted a
  // new token and cut off app processes holding the old one (a detached watcher
  // lost its host connection on every session it resumed).
  // A query suffix makes the loader evaluate the file again as a new module.
  const secondCopy = '?route=second-bundle';
  const authA = await import('../lib/appstore/host-bridge/auth');
  const authB: typeof authA = await import(`../lib/appstore/host-bridge/auth.ts${secondCopy}`);
  assert(authA !== authB, 'The fixture loads two copies of the auth module.');
  const shared = authA.mintHostGrant('dup-app', ['settings:read']);
  assert(authB.currentHostGrant('dup-app')?.token === shared.token, 'A second module copy sees the grant minted by the first.');
  authB.revokeHostGrant('dup-app');
  const managerA = await import('../lib/appstore/runtime-manager');
  const managerB: typeof managerA = await import(`../lib/appstore/runtime-manager.ts${secondCopy}`);
  const dupManifest = { id: 'dup-app', permissions: ['settings:read'], models: [], surfaces: { mcp: [] } } as never;
  const [first, concurrent] = await Promise.all([managerA.ensureAppHostBridge(dupManifest), managerA.ensureAppHostBridge(dupManifest)]);
  assert(first === concurrent, 'Concurrent starts share one bridge.');
  assert(await managerB.ensureAppHostBridge(dupManifest) === first, 'A second module copy reuses the running bridge instead of starting another.');
  assert(authA.currentHostGrant('dup-app')?.token === first.env.CORTEX_HOST_TOKEN, 'The live grant is still the one the first bridge handed out.');
  await managerB.closeAppHostBridge('dup-app');
  assert(!managerA.hasAppHostBridge('dup-app'), 'Closing from any copy closes the one bridge.');

  console.log('verify:appstore-host-bridge OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
