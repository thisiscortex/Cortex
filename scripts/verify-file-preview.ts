import { createServer, type Server } from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * `surfaces.filePreview` (manifest API 1.8) end to end, minus the window.
 *
 * Three things are proven here, in this order of importance:
 *
 * 1. **The path policy.** `POST /api/file-preview/open` receives model-written
 *    text and hands a path to a third-party binary that will read it. Every
 *    escape this suite knows about — traversal, a symlink to a system file
 *    wearing a document extension, a symlinked directory out of the home root,
 *    an extension one app claimed being served by another — must fail BEFORE
 *    the app is contacted.
 * 2. **Discovery degrades, never throws.** It runs inside transcript
 *    rendering, so a corrupt or half-installed package has to mean "no chip".
 * 3. **What the app answers is not trusted.** A non-loopback URL, `localhost`,
 *    or a different port than Cortex recorded for that service is refused —
 *    the answer becomes a window's origin and its navigation lock.
 *
 *   bun scripts/verify-file-preview.ts
 */

// `URL.pathname` keeps the leading slash in `file:///C:/...`, which turns into
// `C:\C:\...` after `path.resolve` on Windows. Decode the file URL through
// Node's platform-aware conversion instead.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_DIR = path.join(REPO_ROOT, 'fixtures', 'cortex-app-file-preview');
const APP_ID = 'file-preview-probe';

// This verifier exercises file-preview routing, not the App Host transport.
// Bun's Windows HTTP shim cannot bind a named pipe, so provide the same
// process-global bridge slot runtime-manager consumes and keep the fixture
// hermetic on every platform. The stand-in service ignores these values.
const fixtureHostToken = 'f'.repeat(64);
const fixtureBridges = new Map<string, Promise<{
  grant: { appId: string; token: string; permissions: readonly string[]; endpoint: string };
  env: Record<string, string>;
  close: () => Promise<void>;
}>>();
fixtureBridges.set(APP_ID, Promise.resolve({
  grant: { appId: APP_ID, token: fixtureHostToken, permissions: ['files:preview'], endpoint: 'fixture' },
  env: { CORTEX_HOST_ENDPOINT: 'fixture:', CORTEX_HOST_TOKEN: fixtureHostToken, CORTEX_APP_ID: APP_ID },
  close: async () => {},
}));
(globalThis as Record<symbol, unknown>)[Symbol.for('cortex.appstore.hostBridges')] = fixtureBridges;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-file-preview-verify-'));
// A real home directory under the temp root, so "inside the home root" is a
// property of this run and not of the machine it runs on.
const HOME = path.join(root, 'home');
const SYSTEM_FILE = process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
  : '/etc/hosts';
fs.mkdirSync(HOME, { recursive: true });

process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
fs.mkdirSync(process.env.CORTEX_DATA_DIR, { recursive: true });
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
fs.writeFileSync(
  path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'),
  JSON.stringify({ whopLicenseKey: 'C-PREVIEW-000001' }),
  { mode: 0o600 },
);

// Nothing real may be contacted. Loopback (the stub app service) passes through.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof realFetch>[0], init?: Parameters<typeof realFetch>[1]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  if (url.includes('127.0.0.1')) return realFetch(input, init);
  if (!url.includes('subscription.invalid')) return new Response('not found', { status: 404 });
  return new Response(JSON.stringify({
    ok: true,
    status: {
      configured: true,
      checkoutConfigured: true,
      subscribed: true,
      status: 'active',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      cancelAtPeriodEnd: false,
      manageUrl: null,
      checkedAt: new Date().toISOString(),
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

let checks = 0;
/** Section marker, so a hang names the stage it hung in. */
function stage(label: string): void {
  console.log(`  .. ${label}`);
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
  checks += 1;
}

function rejects(body: () => unknown, code: string, label: string): void {
  try {
    body();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(actual === code, `${label}: expected code "${code}", got "${actual}" (${(error as Error).message})`);
    return;
  }
  throw new Error(`${label}: expected a rejection, but the value was accepted.`);
}

/** Install `manifest` as app `id` under the temp apps root. */
function installApp(id: string, manifest: unknown, options: { status?: string; ports?: Record<string, number> } = {}): void {
  const appDir = path.join(process.env.CORTEX_APPS_ROOT!, id);
  fs.mkdirSync(path.join(appDir, 'current'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'current', 'cortex-app.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(appDir, 'install-state.json'), JSON.stringify({
    schemaVersion: 1,
    id,
    status: options.status ?? 'installed',
    version: '1.0.0',
    manifestSha256: 'a'.repeat(64),
    strategy: 'package-only',
    installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ports: options.ports ?? {},
    receiptPaths: [appDir],
  }, null, 2));
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
  });
}

const servers: Server[] = [];
const sockets: import('net').Socket[] = [];

/**
 * Cleanup has to be explicit and final.
 *
 * `ensureManagedService` really does spawn the fixture's declared start
 * command, and keep-alive sockets on the stub servers outlive `close()`. Both
 * keep the loop alive long after the assertions are done, and a verifier that
 * passes but never exits reads as a hang in CI.
 */
async function shutdown(): Promise<never> {
  try {
    const { stopManagedServices } = await import('../lib/appstore/runtime-manager');
    const { readCortexAppManifest } = await import('../lib/appstore/manifest');
    const manifestPath = path.join(process.env.CORTEX_APPS_ROOT!, APP_ID, 'current', 'cortex-app.json');
    const manifest = fs.existsSync(manifestPath) ? readCortexAppManifest(manifestPath) : null;
    if (manifest) await stopManagedServices(manifest);
  } catch {
    // Best effort: the temp root is removed below either way.
  }
  for (const socket of sockets) socket.destroy();
  for (const server of servers) server.close();
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(process.exitCode ? Number(process.exitCode) : 0);
}

async function main(): Promise<void> {
  const fixtureManifest = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'cortex-app.json'), 'utf8')) as Record<string, unknown>;

  // -------------------------------------------------------------------------
  // The reserved set really is the set markdown/linkTargets.ts renders itself
  // -------------------------------------------------------------------------
  const { RESERVED_PREVIEW_EXTENSIONS } = await import('../lib/file-preview/reserved-extensions');
  const formatSource = fs.readFileSync(path.join(REPO_ROOT, 'components', 'markdown', 'linkTargets.ts'), 'utf8');
  const inlineMedia = [
    ...(/const IMAGE_EXT = \/\\\.\(([^)]+)\)/.exec(formatSource)?.[1] ?? '').split('|'),
    ...(/const VIDEO_EXT = \/\\\.\(([^)]+)\)/.exec(formatSource)?.[1] ?? '').split('|'),
  ].filter(Boolean);
  assert(inlineMedia.length > 0, 'The media extension regexes in markdown/linkTargets.ts could not be read.');
  for (const alternative of inlineMedia) {
    // `jpe?g` covers two literals; expand the one optional character form used.
    for (const literal of alternative.includes('?')
      ? [alternative.replace(/(.)\?/, ''), alternative.replace('?', '')]
      : [alternative]) {
      assert(
        RESERVED_PREVIEW_EXTENSIONS.includes(`.${literal}`),
        `markdown/linkTargets.ts renders ".${literal}" inline, but an app is allowed to claim it. The reserved `
        + 'set and the renderer have drifted.',
      );
    }
  }
  assert(
    RESERVED_PREVIEW_EXTENSIONS.includes('.html') && RESERVED_PREVIEW_EXTENSIONS.includes('.htm'),
    'HTML is rendered by the core HTML preview window and must stay unclaimable.',
  );

  // -------------------------------------------------------------------------
  // Path policy — the security boundary
  // -------------------------------------------------------------------------
  stage('path policy');
  const { resolveFilePreviewTarget } = await import('../lib/file-preview/path');
  const roots = [HOME, os.tmpdir()];
  const docx = ['.docx'];

  const homeDoc = path.join(HOME, 'spec.docx');
  fs.writeFileSync(homeDoc, 'x');
  assert(
    resolveFilePreviewTarget(homeDoc, docx, roots) === fs.realpathSync.native(homeDoc),
    'A real .docx inside the home root resolves to its CANONICAL path, not the caller\'s string.',
  );

  const tmpDoc = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'preview-doc-')), 'notes.docx');
  fs.writeFileSync(tmpDoc, 'x');
  assert(resolveFilePreviewTarget(tmpDoc, docx, roots).endsWith('notes.docx'), 'A .docx inside the temp root resolves.');

  // An already-canonical path is a legitimate input. On macOS `os.tmpdir()` is
  // `/var/folders/…` whose canonical form is `/private/var/folders/…`, so a
  // containment check that only knew the lexical spelling would refuse a path
  // the user had merely resolved themselves.
  const canonicalTmpRoot = fs.realpathSync.native(os.tmpdir());
  if (canonicalTmpRoot !== path.resolve(os.tmpdir())) {
    const canonicalDoc = path.join(canonicalTmpRoot, path.relative(path.resolve(os.tmpdir()), tmpDoc));
    assert(
      resolveFilePreviewTarget(canonicalDoc, docx, roots) === fs.realpathSync.native(tmpDoc),
      'A path spelled with the canonical form of an allowed root must resolve, not be refused.',
    );
  }

  // `~` is what the agent actually writes, and what the transcript offers a chip
  // for. `path.resolve` treats it as a directory name, so without expansion a
  // real file was reported as missing — the user-visible bug this pins.
  const homeRoots = [os.homedir(), os.tmpdir()];
  const realHomeDoc = path.join(os.homedir(), `cortex-tilde-probe-${process.pid}.docx`);
  fs.writeFileSync(realHomeDoc, 'x');
  try {
    assert(
      resolveFilePreviewTarget(`~/${path.basename(realHomeDoc)}`, docx, homeRoots)
        === fs.realpathSync.native(realHomeDoc),
      'A `~/…` path must resolve to the current user\'s home, not to <cwd>/~/….',
    );
    // A bare `~` is a directory, so it fails on the file check — not on expansion.
    rejects(() => resolveFilePreviewTarget('~', docx, homeRoots), 'file_preview_extension_forbidden',
      'a bare ~ (a directory, never a document)');
    // Somebody ELSE's home cannot be verified, so it must never be expanded to
    // one. The refusal CODE depends on where the process happens to be running
    // (`~user/…` resolves under the cwd), so what is pinned here is the
    // property that matters: it is refused, and never silently rewritten into
    // `/Users/someoneelse/…`.
    let expandedToAnotherHome: string | null = null;
    try {
      expandedToAnotherHome = resolveFilePreviewTarget('~someoneelse/secrets.docx', docx, homeRoots);
    } catch (error) {
      assert(
        error instanceof Error && !/someoneelse\/secrets/.test(String((error as Error).message)),
        'The refusal must not echo an expanded path.',
      );
    }
    assert(
      expandedToAnotherHome === null,
      `A ~user/ path must be refused, not expanded — got ${expandedToAnotherHome}.`,
    );
  } finally {
    fs.rmSync(realHomeDoc, { force: true });
  }

  rejects(() => resolveFilePreviewTarget(`${SYSTEM_FILE}.docx`, docx, roots), 'file_preview_path_forbidden',
    'a path outside every allowed root');
  // Written as raw text with `..` still in it, so this proves `path.resolve`
  // collapses traversal BEFORE containment is checked — a check done on the
  // uncollapsed string would see a path that starts inside the home root.
  rejects(() => resolveFilePreviewTarget(path.join(HOME, '..', '..', '..', '..', '..', `${SYSTEM_FILE}.docx`), docx, roots),
    'file_preview_path_forbidden', 'a traversal out of every allowed root');

  const wrongType = path.join(HOME, 'notes.txt');
  fs.writeFileSync(wrongType, 'x');
  rejects(() => resolveFilePreviewTarget(wrongType, docx, roots), 'file_preview_extension_forbidden',
    'a .txt handed to a handler that claims only .docx');
  // An app claiming .docx must not receive an .xlsx just because ANOTHER
  // installed app can open one.
  const otherType = path.join(HOME, 'book.xlsx');
  fs.writeFileSync(otherType, 'x');
  rejects(() => resolveFilePreviewTarget(otherType, docx, roots), 'file_preview_extension_forbidden',
    'an .xlsx handed to a docx-only handler');

  // The step that defeats `~/report.docx -> /etc/hosts`.
  const evilLink = path.join(HOME, 'evil.docx');
  fs.symlinkSync(SYSTEM_FILE, evilLink);
  rejects(() => resolveFilePreviewTarget(evilLink, docx, roots), 'file_preview_path_forbidden',
    'a home symlink whose target is a system file wearing a .docx name');

  // Checked against the home root ALONE: the escape target has to be somewhere
  // this process can really write, and everything writable here is under the
  // temp root, which the default policy also allows.
  const outside = fs.mkdtempSync(path.join(root, 'outside-'));
  fs.writeFileSync(path.join(outside, 'leak.docx'), 'x');
  const linkedDir = path.join(HOME, 'linked');
  fs.symlinkSync(outside, linkedDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert(
    fs.existsSync(path.join(linkedDir, 'leak.docx')),
    'The symlinked directory really resolves, so the rejection below is the policy and not a broken fixture.',
  );
  rejects(() => resolveFilePreviewTarget(path.join(linkedDir, 'leak.docx'), docx, [HOME]), 'file_preview_path_forbidden',
    'a symlinked directory escaping the allowed root');

  const dir = path.join(HOME, 'folder.docx');
  fs.mkdirSync(dir);
  rejects(() => resolveFilePreviewTarget(dir, docx, roots), 'file_preview_not_found', 'a directory');
  rejects(() => resolveFilePreviewTarget(path.join(HOME, 'ghost.docx'), docx, roots), 'file_preview_not_found',
    'a path that does not exist');
  rejects(() => resolveFilePreviewTarget(`${homeDoc}\n${SYSTEM_FILE}`, docx, roots), 'file_preview_path_forbidden',
    'an embedded newline');
  rejects(() => resolveFilePreviewTarget('', docx, roots), 'file_preview_path_required', 'an empty path');
  rejects(() => resolveFilePreviewTarget(`${'a'.repeat(5000)}.docx`, docx, roots), 'file_preview_path_forbidden',
    'a path past the length bound');

  // -------------------------------------------------------------------------
  // Discovery — degrades to "no chip", never throws
  // -------------------------------------------------------------------------
  stage('discovery');
  const { listInstalledFilePreviewHandlers, filePreviewHandlerFor } = await import('../lib/file-preview/discovery');
  assert(listInstalledFilePreviewHandlers().length === 0, 'With no apps installed, nothing claims an extension.');
  assert(filePreviewHandlerFor('.docx') === null, 'With no apps installed, no handler is returned.');

  installApp(APP_ID, fixtureManifest, { ports: { control: 1 } });
  assert(listInstalledFilePreviewHandlers().length === 1, 'One installed claimant is discovered.');
  assert(filePreviewHandlerFor('.DOCX')?.appId === APP_ID, 'Extension lookup is case-insensitive.');
  assert(
    filePreviewHandlerFor('.docx')?.extensions.join(',') === '.docx,.xlsx',
    'The handler reports every extension it claims.',
  );
  assert(filePreviewHandlerFor('.pptx') === null, 'An unclaimed extension has no handler.');

  // Two claimants: appId-sorted, deterministic, first wins.
  installApp('aaa-preview', { ...fixtureManifest, id: 'aaa-preview' }, { ports: { control: 2 } });
  assert(
    listInstalledFilePreviewHandlers().map((handler) => handler.appId).join(',') === `aaa-preview,${APP_ID}`,
    'Two claimants are returned appId-sorted, so which one wins never depends on directory order.',
  );
  assert(filePreviewHandlerFor('.docx')?.appId === 'aaa-preview', 'The first appId-sorted claimant wins.');
  fs.rmSync(path.join(process.env.CORTEX_APPS_ROOT!, 'aaa-preview'), { recursive: true, force: true });

  // A package mid-install is not installed.
  installApp('installing-preview', { ...fixtureManifest, id: 'installing-preview' }, { status: 'installing' });
  assert(
    !listInstalledFilePreviewHandlers().some((handler) => handler.appId === 'installing-preview'),
    'A package still installing must not claim extensions.',
  );

  // A corrupt manifest is swallowed, and its neighbours still resolve.
  const corrupt = path.join(process.env.CORTEX_APPS_ROOT!, 'corrupt-preview');
  installApp('corrupt-preview', { ...fixtureManifest, id: 'corrupt-preview' });
  fs.writeFileSync(path.join(corrupt, 'current', 'cortex-app.json'), '{ not json');
  const afterCorrupt = listInstalledFilePreviewHandlers();
  assert(
    afterCorrupt.length === 1 && afterCorrupt[0]!.appId === APP_ID,
    'A corrupt third-party package is skipped without failing discovery for everyone else.',
  );
  fs.rmSync(corrupt, { recursive: true, force: true });
  fs.rmSync(path.join(process.env.CORTEX_APPS_ROOT!, 'installing-preview'), { recursive: true, force: true });

  // -------------------------------------------------------------------------
  // Routes — what the app answers is not trusted
  // -------------------------------------------------------------------------
  stage('routes');
  const open = await import('../app/api/file-preview/open/route');
  const handlers = await import('../app/api/file-preview/handlers/route');
  const postPath = (candidate: unknown) => new Request('http://127.0.0.1/x', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: candidate }),
  });

  const listed = await (await handlers.GET()).json() as { handlers: Array<{ appId: string; extensions: string[] }> };
  assert(listed.handlers.length === 1 && listed.handlers[0]!.appId === APP_ID, 'The handlers route lists the claimant.');
  assert(
    !JSON.stringify(listed).includes('openPath'),
    'The handlers route must not leak the app\'s private openPath to the renderer.',
  );

  /** Reinstall the fixture with `port` recorded, and answer `openUrl` from a stub. */
  const withStub = async (
    reply: (port: number) => { status?: number; body: unknown; delayMs?: number },
  ): Promise<{ port: number }> => {
    let received: unknown = null;
    const server = createServer((request, response) => {
      // `ensureManagedService` health-checks before it POSTs, and its wait is
      // two minutes long. A stub that only answered the open path would look
      // like a hang rather than a failure.
      if (request.url === '/health') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"ok":true}');
        return;
      }
      let raw = '';
      request.on('data', (chunk) => { raw += chunk; });
      request.on('end', () => {
        received = raw;
        const port = (server.address() as { port: number }).port;
        const answer = reply(port);
        const send = (): void => {
          response.writeHead(answer.status ?? 200, { 'content-type': 'application/json' });
          response.end(JSON.stringify(answer.body));
        };
        if (answer.delayMs) setTimeout(send, answer.delayMs).unref();
        else send();
      });
    });
    server.on('connection', (socket) => { sockets.push(socket); });
    servers.push(server);
    const port = await listen(server);
    installApp(APP_ID, fixtureManifest, { ports: { control: port } });
    Object.defineProperty(server, 'receivedBody', { get: () => received, configurable: true });
    return { port };
  };

  stage('routes: happy path');
  const happy = await withStub((port) => ({ body: { openUrl: `http://127.0.0.1:${port}/doc/abc` } }));
  const opened = await open.POST(postPath(homeDoc));
  const openedBody = await opened.json() as { url?: string; appId?: string; path?: string };
  assert(opened.status === 200, `A real document opens, got ${opened.status} (${JSON.stringify(openedBody)}).`);
  assert(openedBody.url === `http://127.0.0.1:${happy.port}/doc/abc`, 'The app\'s openUrl is returned verbatim.');
  assert(openedBody.appId === APP_ID, 'The resolved app id is returned so the window can be keyed by it.');
  assert(
    openedBody.path === fs.realpathSync.native(homeDoc),
    'The canonical path is returned, so the window title names the file that was really opened.',
  );

  // The forbidden path must never reach the app at all.
  stage('routes: forbidden path is never forwarded');
  const forbiddenStub = await withStub((port) => ({ body: { openUrl: `http://127.0.0.1:${port}/doc/abc` } }));
  const forbidden = await open.POST(postPath(evilLink));
  assert(forbidden.status === 403, `A symlink escape is refused, got ${forbidden.status}.`);
  assert(
    (await forbidden.json() as { code?: string }).code === 'file_preview_path_forbidden',
    'A refused path names a machine-readable cause.',
  );
  assert(
    (forbiddenStub as unknown as { port: number }) && (servers[servers.length - 1] as unknown as { receivedBody: unknown }).receivedBody === null,
    'The app must never be contacted for a path that failed the policy.',
  );

  const unclaimed = await open.POST(postPath(path.join(HOME, 'deck.pptx')));
  assert(unclaimed.status === 404, `An extension nobody claims is a 404, got ${unclaimed.status}.`);
  assert(
    (await unclaimed.json() as { code?: string }).code === 'file_preview_unavailable',
    'An unclaimed extension reports file_preview_unavailable, which is what a stale transcript sees after an uninstall.',
  );

  // Untrusted answers.
  stage('routes: untrusted answers');
  await withStub(() => ({ body: { openUrl: 'http://198.51.100.7:26380/doc/abc' } }));
  const nonLoopback = await open.POST(postPath(homeDoc));
  assert(nonLoopback.status === 502, `A non-loopback openUrl is refused, got ${nonLoopback.status}.`);
  assert((await nonLoopback.json() as { code?: string }).code === 'unsafe_open_url', 'A non-loopback URL names unsafe_open_url.');

  // `localhost` resolves through the system resolver, so it is NOT loopback for
  // this purpose. Pinned here because it is the widening somebody will propose.
  const localhostStub = await withStub((port) => ({ body: { openUrl: `http://localhost:${port}/doc/abc` } }));
  const viaLocalhost = await open.POST(postPath(homeDoc));
  assert(viaLocalhost.status === 502, `A localhost openUrl is refused, got ${viaLocalhost.status}.`);
  assert(
    (await viaLocalhost.json() as { code?: string }).code === 'unsafe_open_url',
    'A localhost URL is refused as non-loopback, not accepted as an alias for 127.0.0.1.',
  );
  assert(localhostStub.port > 0, 'The localhost stub really was listening, so the refusal was not an artefact.');

  await withStub((port) => ({ body: { openUrl: `http://127.0.0.1:${port === 1 ? 2 : port + 1}/doc/abc` } }));
  const wrongPort = await open.POST(postPath(homeDoc));
  assert(wrongPort.status === 502, `A loopback URL on another port is refused, got ${wrongPort.status}.`);
  assert(
    (await wrongPort.json() as { code?: string }).code === 'unsafe_preview_origin',
    'A URL outside the app\'s own service port names unsafe_preview_origin: it would become the window\'s origin.',
  );

  // The 10s budget: the handler mints a URL, it does not render.
  stage('routes: timeout budget (takes ~10s)');
  await withStub((port) => ({ body: { openUrl: `http://127.0.0.1:${port}/doc/abc` }, delayMs: 15_000 }));
  const timedOut = await open.POST(postPath(homeDoc));
  assert(timedOut.status === 503, `A handler slower than the budget is a 503, got ${timedOut.status}.`);
  assert(
    (await timedOut.json() as { code?: string }).code === 'file_preview_timeout',
    'A slow openPath names file_preview_timeout rather than a generic backend failure.',
  );

  // No recorded port: installed, but with nothing to talk to.
  installApp(APP_ID, fixtureManifest, { ports: {} });
  const noPort = await open.POST(postPath(homeDoc));
  assert(noPort.status === 409, `An app with no recorded port is a 409, got ${noPort.status}.`);
  assert(
    (await noPort.json() as { code?: string }).code === 'file_preview_backend_missing',
    'A missing service port tells the user to update or repair the app.',
  );

  console.log(`\n${checks} checks passed.`);
  console.log('verify:file-preview OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(shutdown);
