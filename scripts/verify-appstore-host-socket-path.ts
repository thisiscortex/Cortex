import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * A deep app data dir pushed `<root>/runtime/host.sock` past the AF_UNIX limit
 * and the bridge died with `listen EINVAL`. The bridge must fall back to a short
 * stable path, really bind there, and remove it on uninstall.
 */
const base = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'cxsock-'));
const deep = path.join(base, 'a'.repeat(60), 'b'.repeat(60), 'c'.repeat(30), 'apps');
fs.mkdirSync(deep, { recursive: true });
process.env.CORTEX_APPS_ROOT = deep;

async function main(): Promise<void> {
  const { resolveHostSocketPath, shortHostSocketPath, MAX_UNIX_SOCKET_BYTES, HostSocketPathError } = await import('../lib/appstore/host-bridge/socket-path');
  const { appPaths } = await import('../lib/appstore/paths');
  const { hostEndpointFor } = await import('../lib/appstore/host-bridge/auth');
  const { ensureAppHostBridge, closeAppHostBridge } = await import('../lib/appstore/runtime-manager');

  // Pure helper.
  assert.equal(resolveHostSocketPath('x', '/short/host.sock', '/tmp'), '/short/host.sock');
  const long = `/${'d'.repeat(150)}/runtime/host.sock`;
  const short = resolveHostSocketPath('x', long, '/tmp');
  assert.match(short.replace(/\\/g, '/'), /^\/tmp\/cx-[0-9a-f]{8}\.sock$/);
  assert.equal(resolveHostSocketPath('x', long, '/tmp'), short, 'stable across calls');
  assert.notEqual(shortHostSocketPath('y', long, '/tmp'), short, 'distinct per app');
  assert.throws(
    () => resolveHostSocketPath('x', long, `/${'t'.repeat(150)}`, 10),
    (error: unknown) => error instanceof HostSocketPathError && error.code === 'socket_path_too_long',
  );

  if (process.platform === 'win32') {
    console.log('verify:appstore-host-socket-path OK (pure checks only on Windows)');
    return;
  }

  // Real bind under a >140 byte data dir.
  const natural = appPaths('probe').hostSocket;
  assert.ok(Buffer.byteLength(natural) > 140, `fixture must be deep: ${Buffer.byteLength(natural)}`);
  const endpoint = hostEndpointFor('probe');
  assert.ok(Buffer.byteLength(endpoint) <= MAX_UNIX_SOCKET_BYTES, endpoint);
  assert.notEqual(endpoint, natural);

  const manifest = { id: 'probe', permissions: ['settings:read'], models: undefined, surfaces: {} } as never;
  const bridge = await ensureAppHostBridge(manifest);
  assert.equal(bridge.grant.endpoint, endpoint);
  assert.ok(fs.existsSync(endpoint), 'short socket exists');
  await new Promise<void>((resolve, reject) => {
    const client = net.connect(endpoint, () => { client.destroy(); resolve(); });
    client.once('error', reject);
  });

  await closeAppHostBridge('probe', { clearEvents: true });
  assert.ok(!fs.existsSync(endpoint), 'uninstall removes the short socket');
  console.log('verify:appstore-host-socket-path OK');
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.stack || error.message : error); process.exitCode = 1; })
  .finally(() => { fs.rmSync(base, { recursive: true, force: true }); });
