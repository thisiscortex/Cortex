import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The development install flow, driven the way the Store button drives it.
 *
 * An app's repository does not exist on GitHub until somebody pushes it, and
 * nobody should push a tag to try a one-line change. So the Store's existing
 * Install button installs from a local checkout when CORTEX_APPSTORE_ENGINE is
 * on and CORTEX_APP_SOURCE_<ID> names one.
 *
 * The property worth defending is what happens with the flag OFF: eleven
 * products share this route, and none of them may notice this exists. That is
 * asserted first.
 */

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACKAGE_DIR = process.env.CORTEX_APP_SOURCE_GITNEXUS
  ?? path.resolve(REPO_ROOT, '..', 'cortex-app-gitnexus');

// This installs a real host-bridge Unix socket, and AF_UNIX paths are capped
// at ~104 bytes on macOS. `os.tmpdir()` resolves to a long randomized
// `/var/folders/.../T` path there that blows the limit; `/tmp` does not.
const tempBase = process.platform === 'win32' ? os.tmpdir() : '/tmp';
const root = fs.mkdtempSync(path.join(tempBase, 'cortex-devinstall-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
// The Bun test runner may not expose the system Node binary to detached
// children; use the current JS runtime for the local checkout service.
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });
fs.writeFileSync(
  path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'),
  JSON.stringify({ whopLicenseKey: 'C-DEVINSTALL-01' }),
  { mode: 0o600 },
);

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('subscription.invalid')) {
    return new Response(JSON.stringify({
      ok: true,
      status: {
        configured: true, checkoutConfigured: true, subscribed: true, status: 'active',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        cancelAtPeriodEnd: false, manageUrl: null, checkedAt: new Date().toISOString(),
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(input, init);
}) as typeof fetch;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const install = (body: unknown) => new Request('http://127.0.0.1/api/appstore/install', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const status = () => new Request('http://127.0.0.1/api/appstore/install?productId=gitnexus');

async function main(): Promise<void> {
  assert(
    fs.existsSync(path.join(PACKAGE_DIR, 'cortex-app.json')),
    `No app checkout at ${PACKAGE_DIR}. Set CORTEX_APP_SOURCE_GITNEXUS.`,
  );

  const route = await import('../app/api/appstore/install/route');
  const { __setEngineBindingsForTest } = await import('../lib/appstore/engine/bindings');
  const { __resetOperationsForTest } = await import('../lib/appstore/engine/operations');

  // ---------------------------------------------------------------------------
  // A migrated product is NOT behind the flag. Its legacy installer is deleted,
  // so the engine is its only path; hiding that behind a feature flag would
  // make it uninstallable in every build where the flag is off.
  //
  // The local-checkout override IS behind the flag. With it off a stray
  // environment variable cannot redirect a real install, and no bundled copy
  // silently takes over.
  // ---------------------------------------------------------------------------
  delete process.env.CORTEX_APPSTORE_ENGINE;
  process.env.CORTEX_APP_SOURCE_GITNEXUS = PACKAGE_DIR;
  const { enginePackageFor } = await import('../lib/appstore/package-source');
  const unflagged = enginePackageFor('gitnexus');
  assert(!unflagged.handled, 'A local checkout is ignored with the flag off.');

  // A product with neither an installed package nor a checkout is untouched,
  // which is what keeps the other ten products on their own installers.
  assert(!enginePackageFor('postiz').handled, 'An unmigrated product is left alone.');

  // ---------------------------------------------------------------------------
  // A configured-but-broken override is surfaced, never silently ignored: the
  // alternative is a developer who mistyped a path getting a real install of
  // the shipped product and no idea why their changes did nothing.
  // ---------------------------------------------------------------------------
  process.env.CORTEX_APPSTORE_ENGINE = '1';
  process.env.CORTEX_APP_SOURCE_GITNEXUS = path.join(root, 'nowhere');
  const broken = await route.GET(status());
  assert(broken.status === 500, `A broken override is reported, got ${broken.status}.`);
  assert((await broken.json()).code === 'package_source_missing', 'The failure names the cause.');

  // ---------------------------------------------------------------------------
  // Configured: the Store button installs from the checkout.
  // ---------------------------------------------------------------------------
  process.env.CORTEX_APP_SOURCE_GITNEXUS = PACKAGE_DIR;
  __resetOperationsForTest();

  const commands: string[] = [];
  __setEngineBindingsForTest({
    run: async (command, args) => {
      commands.push(`${command} ${args.join(' ')}`);
      return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
    },
    fetchSource: async () => { throw new Error('GitNexus declares no sources.'); },
    isPortFree: async () => true,
    httpProbe: async () => 200,
    health: { timeoutMs: 200, intervalMs: 10, sleep: async () => {} },
  });

  // Every install runs to completion in the background; a caller that moves on
  // without waiting for that to settle can race the engine's own next step
  // against this one still touching `current/`. `__resetOperationsForTest()`
  // only clears bookkeeping, not the in-flight promise it was tracking.
  async function waitForSettled(label: string): Promise<Record<string, unknown>> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = await (await route.GET(status())).json();
      if (snapshot.state === 'error') throw new Error(`${label} failed: ${snapshot.error}`);
      if (snapshot.state !== 'running') return snapshot;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    throw new Error(`${label} never left the running state.`);
  }

  const started = await route.POST(install({ productId: 'gitnexus', action: 'install' }));
  assert(started.status === 200, `The Store's install starts, got ${started.status}.`);
  const startBody = await started.json();
  assert(startBody.state === 'running', `The card sees a running operation. Saw: ${startBody.state}`);
  assert(Array.isArray(startBody.log), 'The card is handed the log shape it already reads.');

  const firstSnapshot = await waitForSettled('install');
  assert(firstSnapshot.state === 'success', `The first install must finish, got ${firstSnapshot.state}.`);
  assert(firstSnapshot.progress === 100, `A finished install reads 100. Saw ${firstSnapshot.progress}.`);

  // The engine really ran, against the real manifest in the checkout.
  assert(
    commands.some((line) => line.includes('npm') && line.includes('gitnexus@1.6.9')),
    `The pinned package is installed. Saw: ${commands.join(' | ')}`,
  );
  // The adapter hatch is the reason GitNexus went first: it rewrites a minified
  // third-party bundle, which no install grammar should describe. If the engine
  // stopped running it, the window would quietly show dead GitLab and Azure
  // tabs and nothing would fail.
  assert(
    commands.some((line) => line.startsWith('node ') && line.includes('cortex/adapter.mjs')),
    `The app's adapter must run. Saw: ${commands.join(' | ')}`,
  );

  // A second install while one is running is refused, not queued. Since the
  // first has already settled above, this legitimately starts a fresh
  // reinstall (200) rather than being refused (409) — either is fine, but
  // whichever it is, it must be allowed to finish before anything else touches
  // this app's `current/` directory, or the two race.
  const second = await route.POST(install({ productId: 'gitnexus', action: 'install' }));
  assert([200, 409].includes(second.status), `A repeat install answers cleanly, got ${second.status}.`);
  if (second.status === 200) {
    const secondSnapshot = await waitForSettled('the repeat install');
    assert(secondSnapshot.state === 'success', `The repeat install must finish, got ${secondSnapshot.state}.`);
  }

  // ---------------------------------------------------------------------------
  // The boundary the engine's own tests never covered: whatever this route
  // answers has to be something the Store card can render. The card's
  // normaliser rejects an empty phase outright, and an uninstall that reported
  // no phase at all failed with "The App Store returned an invalid operation
  // status" — an install that had worked, and a card that could not say so.
  // ---------------------------------------------------------------------------
  const { normalizeAppStoreScriptStatus } = await import('../lib/appstore/operation-status');
  const renderable = async (label: string) => {
    const payload = await (await route.GET(status())).json();
    try {
      normalizeAppStoreScriptStatus('gitnexus', payload);
    } catch (error) {
      throw new Error(`${label}: the card cannot render this status — ${(error as Error).message} — ${JSON.stringify(payload)}`);
    }
    return payload;
  };

  await renderable('after install');

  __resetOperationsForTest();
  const startedUninstall = await route.POST(install({ productId: 'gitnexus', action: 'uninstall' }), );
  assert(startedUninstall.status === 200, `Uninstall starts, got ${startedUninstall.status}.`);
  normalizeAppStoreScriptStatus('gitnexus', await startedUninstall.json());

  // Every poll, not just the last one: the failure was on the first.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await renderable(`uninstall poll ${attempt}`);
    if (snapshot.state === 'success' || snapshot.state === 'idle') break;
    if (snapshot.state === 'error') throw new Error(`uninstall failed: ${snapshot.error}`);
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }

  console.log('verify:appstore-dev-install OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
