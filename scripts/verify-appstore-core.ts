import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';

// Isolate all App Store state under a throwaway dir before importing app modules.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-appstore-verify-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MANIFESTS_DIR = path.join(SCRIPT_DIR, '..', 'lib', 'appstore', 'manifests');

/** Run `body`, asserting it throws a manifest error carrying `code`. */
function rejects(
  body: () => unknown,
  code: string,
  label: string,
): void {
  try {
    body();
  } catch (error) {
    const actual = (error as { code?: string }).code;
    assert(
      actual === code,
      `${label}: expected code "${code}", got "${actual}" (${(error as Error).message})`,
    );
    return;
  }
  throw new Error(`${label}: expected a rejection, but the value was accepted.`);
}

async function main(): Promise<void> {
  const { validateCortexAppManifest, parseCortexAppManifestBytes, readCortexAppManifest } =
    await import('../lib/appstore/manifest');
  const { normalizeAppLaunchStatus } = await import('../lib/appstore/launch-status');
  const { appPaths, appRoot, resolveAppPath } = await import('../lib/appstore/paths');
  const {
    absentAppInstallState,
    needsUpgrade,
    readAppInstallState,
    writeAppInstallState,
  } = await import('../lib/appstore/state');

  // -------------------------------------------------------------------------
  // The reference manifests must describe what the shipped installers do today.
  // This is the P0 cross-check: if the schema cannot express a real product,
  // the schema is wrong, not the product.
  // -------------------------------------------------------------------------

  const openbot = readCortexAppManifest(path.join(MANIFESTS_DIR, 'openbot.cortex-app.json'));
  assert(openbot, 'The OpenBot reference manifest is missing.');
  assert(openbot.install.strategy === 'docker-compose', 'OpenBot installs as a compose stack.');
  assert(
    openbot.install.sources[0]?.commit === '6826e11afd52f03c30af2d873203792acad95f63',
    'OpenBot must pin the upstream commit the installer clones (lib/openbot-shell.ts).',
  );
  assert(
    Object.keys(openbot.install.compose?.images ?? {}).length === 0,
    'OpenBot builds its images locally; upstream publishes none.',
  );
  assert(
    openbot.run.managed?.services.length === 2,
    'OpenBot supervises two services (supervisor + app), each with its own health check.',
  );
  assert(
    openbot.run.managed?.services.map((s) => s.portRange[0]).join(',') === '4500,3001',
    'OpenBot retains its legacy manifest ranges for older hosts.',
  );
  assert(
    openbot.run.managed?.services.every((service) => service.portAllocation === 'host'),
    'OpenBot services use product-owned App Store port blocks on API 1.17 hosts.',
  );
  assert(openbot.surfaces.mcp[0]?.name === 'openbot', 'OpenBot keeps its MCP server name.');
  assert(openbot.surfaces.window && 'route' in openbot.surfaces.window && openbot.surfaces.window.route === '/openbot', 'OpenBot opens app/openbot.');
  assert(
    openbot.install.materialize.length === 5,
    'OpenBot ships a five-file tenant package (TENANT_FILES in lib/openbot-installer.ts).',
  );
  assert(
    openbot.install.materialize.every((entry) => !entry.into.startsWith('current/')),
    'Materialized config lands in data/, or the next upgrade wipes it.',
  );
  assert(
    openbot.install.adapter === null,
    'OpenBot needs no bespoke adapter; everything it does is declarable.',
  );

  // A valid manifest, used as the base for each rejection case below.
  const base = JSON.parse(
    fs.readFileSync(path.join(MANIFESTS_DIR, 'openbot.cortex-app.json'), 'utf8'),
  ) as Record<string, unknown>;
  const legacyBase = structuredClone(base) as any;
  legacyBase.cortexApiRange = '>=1.2 <2';
  for (const service of legacyBase.run.managed.services) delete service.portAllocation;
  const withBase = (patch: Record<string, unknown>): unknown => ({ ...structuredClone(legacyBase), ...patch });

  rejects(
    () => validateCortexAppManifest({ ...structuredClone(base), cortexApiRange: '>=1.16 <2' }),
    'manifest_host_ports_api_range',
    'host-owned ports on an older App API',
  );

  // Managed runtimes (API 1.22): an app that names python/ffmpeg/uv must say so, or an older Cortex
  // would try to install it and fail on a preflight tool it does not know.
  for (const tool of ['python>=3', 'ffmpeg', 'uv']) {
    const withTool = (range: string): unknown => {
      const m = structuredClone(base) as any;
      m.cortexApiRange = range;
      m.install.preflight = [...(m.install.preflight ?? []), tool];
      return m;
    };
    rejects(() => validateCortexAppManifest(withTool('>=1.21 <2')), 'manifest_managed_runtime_api_range', `${tool} preflight on API 1.21`);
    validateCortexAppManifest(withTool('>=1.22 <2'));
  }

  // -------------------------------------------------------------------------
  // Untrusted input: every rejection must name a machine-readable cause.
  // -------------------------------------------------------------------------

  rejects(
    () => validateCortexAppManifest(withBase({ surprise: true })),
    'manifest_unknown_property',
    'unknown top-level property',
  );

  rejects(
    () => validateCortexAppManifest(withBase({ schemaVersion: 2 })),
    'manifest_schema_version',
    'future schema version',
  );

  rejects(
    () => parseCortexAppManifestBytes(Buffer.from('{"id":"a","id":"b"}', 'utf8')),
    'manifest_duplicate_key',
    'duplicate object key',
  );

  // A range is not a pin.
  rejects(
    () => validateCortexAppManifest(withBase({
      install: { strategy: 'npm-pin', npm: { package: 'gitnexus', version: '^1.6.9' } },
    })),
    'manifest_invalid',
    'npm version range',
  );

  // A compose stack that pins neither images nor source installs "whatever the
  // registry serves today" — the exact supply-chain hole the plan calls out.
  rejects(
    () => validateCortexAppManifest(withBase({
      install: { strategy: 'docker-compose', compose: { file: 'deploy/compose.yaml' } },
    })),
    'manifest_unpinned',
    'unpinned compose stack',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      install: { strategy: 'npm-pin', npm: { package: 'gitnexus', version: '1.6.9' }, compose: { file: 'x.yaml' } },
    })),
    'manifest_strategy_mismatch',
    'strategy carrying another strategy block',
  );

  rejects(
    () => validateCortexAppManifest(withBase({ install: { strategy: 'git-pin' } })),
    'manifest_strategy_incomplete',
    'git-pin without a source',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      install: {
        strategy: 'git-pin',
        sources: [{
          id: 'upstream',
          kind: 'git',
          repo: 'http://github.com/x/y.git',
          commit: 'a'.repeat(40),
          into: 'upstream',
        }],
      },
    })),
    'manifest_insecure_source',
    'source fetched over http',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      install: {
        strategy: 'git-pin',
        sources: [{
          id: 'upstream',
          kind: 'git',
          repo: 'https://token:x@github.com/x/y.git',
          commit: 'a'.repeat(40),
          into: 'upstream',
        }],
      },
    })),
    'manifest_insecure_source',
    'source URL embedding credentials',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      install: {
        strategy: 'npm-pin',
        npm: { package: 'gitnexus', version: '1.6.9' },
        materialize: [
          { from: 'cortex/a.yaml', into: 'tenant/model.yaml' },
          { from: 'cortex/b.yaml', into: 'tenant/model.yaml' },
        ],
      },
    })),
    'manifest_materialize_collision',
    'two materialize entries writing the same file',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      install: {
        strategy: 'npm-pin',
        npm: { package: 'gitnexus', version: '1.6.9' },
        adapter: '../../../usr/bin/env',
      },
    })),
    'manifest_path_escape',
    'adapter path escaping the install dir',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      surfaces: { settings: { entry: '../../../etc/passwd', title: 'Bad', service: 'control' } },
    })),
    'manifest_path_escape',
    'settings entry traversal',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      surfaces: { settings: { entry: '/etc/passwd', title: 'Bad', service: 'control' } },
    })),
    'manifest_absolute_path',
    'absolute settings entry',
  );

  rejects(
    () => validateCortexAppManifest(withBase({ surfaces: { mcp: [] } })),
    'manifest_missing_property',
    'missing explicit settings surface',
  );
  const settingsPage = validateCortexAppManifest(withBase({
    surfaces: {
      window: { route: '/probe', title: 'Probe' },
      settings: { entry: 'settings/index.html', title: 'Probe Settings', service: 'supervisor' },
    },
  }));
  assert(settingsPage.surfaces.settings !== false && settingsPage.surfaces.settings.entry === 'settings/index.html', 'An app-owned settings entry is preserved.');
  const managedWindow = validateCortexAppManifest(withBase({
    permissions: ['events:read', 'dialogs:pick-directory'],
    subscriptions: { events: ['turn.completed'] },
    surfaces: {
      window: { title: 'Probe', service: 'supervisor', openPath: '/api/open' },
      settings: false,
    },
  }));
  assert(
    managedWindow.surfaces.window && 'openPath' in managedWindow.surfaces.window,
    'A managed window surface preserves its service/openPath contract.',
  );
  // API 1.7: a launch window starts the app's own native window, so it needs
  // no openUrl, and an older range is refused instead of reaching a host that
  // would open a window for it.
  const launchWindow = { title: 'Probe', service: 'supervisor', launchPath: '/api/launch' };
  const launched = validateCortexAppManifest(withBase({
    cortexApiRange: '>=1.7 <2',
    surfaces: { window: launchWindow, settings: false },
  }));
  assert(
    launched.surfaces.window && 'launchPath' in launched.surfaces.window
      && launched.surfaces.window.launchPath === '/api/launch' && !('openPath' in launched.surfaces.window),
    'A launch window surface preserves its service/launchPath contract.',
  );
  rejects(
    () => validateCortexAppManifest(withBase({ surfaces: { window: launchWindow, settings: false } })),
    'manifest_window_launch_api_range',
    'launch window under an API range older than 1.7',
  );
  rejects(
    () => validateCortexAppManifest(withBase({
      cortexApiRange: '>=1.7 <2',
      surfaces: { window: { ...launchWindow, openPath: '/api/open' }, settings: false },
    })),
    'manifest_invalid',
    'window declaring both openPath and launchPath',
  );
  rejects(
    () => validateCortexAppManifest(withBase({
      cortexApiRange: '>=1.7 <2',
      surfaces: { window: { ...launchWindow, service: 'missing' }, settings: false },
    })),
    'manifest_window_service_missing',
    'launch window referencing an unknown service',
  );

  // API 1.8: a file preview surface claims document extensions, and everything
  // about that claim is untrusted third-party text.
  const filePreview = {
    title: 'Office Preview',
    service: 'supervisor',
    openPath: '/cortex/file-preview',
    extensions: ['.docx', '.xlsx', '.pptx'],
  };
  const withFilePreview = (patch: Record<string, unknown> = {}): unknown => withBase({
    cortexApiRange: '>=1.8 <2',
    permissions: ['files:preview'],
    surfaces: { window: { route: '/probe', title: 'Probe' }, settings: false, filePreview },
    ...patch,
  });
  const previewing = validateCortexAppManifest(withFilePreview());
  assert(
    previewing.surfaces.filePreview?.extensions.join(',') === '.docx,.xlsx,.pptx',
    'A file preview surface preserves its claimed extensions in order.',
  );
  assert(
    previewing.surfaces.filePreview?.openPath === '/cortex/file-preview',
    'A file preview surface preserves its openPath contract.',
  );
  assert(
    validateCortexAppManifest(withBase({ surfaces: { window: { route: '/probe', title: 'Probe' }, settings: false } }))
      .surfaces.filePreview === null,
    'A manifest declaring no file preview surface reads as null, not undefined.',
  );
  rejects(
    () => validateCortexAppManifest(withFilePreview({ cortexApiRange: '>=1.7 <2' })),
    'manifest_file_preview_api_range',
    'file preview under an API range older than 1.8',
  );
  rejects(
    () => validateCortexAppManifest(withFilePreview({ permissions: [] })),
    'manifest_file_preview_permission_missing',
    'file preview without the files:preview permission',
  );

  // API 1.9: models are pinned manifest data. An app gets a declaration id,
  // never a general-purpose URL or hash parameter for the host downloader.
  const hfModel = {
    id: 'whisper',
    store: 'hf',
    repo: 'openai/whisper',
    revision: 'a'.repeat(40),
    files: ['config.json'],
    sizeBytes: 1,
    required: false,
  };
  const modelApp = validateCortexAppManifest(withBase({
    cortexApiRange: '>=1.9 <2',
    permissions: ['models:ensure'],
    models: [hfModel],
  }));
  assert(
    modelApp.models.length === 1 && modelApp.models[0]?.key === 'hf:openai/whisper',
    'A pinned App API 1.9 model declaration is normalized to its shared-store key.',
  );
  rejects(
    () => validateCortexAppManifest(withBase({ models: [hfModel] })),
    'manifest_models_api_range',
    'models under an API range older than 1.9',
  );
  rejects(
    () => validateCortexAppManifest(withBase({
      cortexApiRange: '>=1.9 <2',
      models: [{ ...hfModel, revision: 'main' }],
    })),
    'manifest_model_unpinned',
    'an unpinned Hugging Face model declaration',
  );
  rejects(
    () => validateCortexAppManifest(withBase({
      cortexApiRange: '>=1.9 <2',
      models: [{ ...hfModel, url: 'https://example.com/not-allowed' }],
    })),
    'manifest_unknown_property',
    'a model declaration with an unknown property',
  );
  rejects(
    () => validateCortexAppManifest(withFilePreview({
      surfaces: {
        window: { route: '/probe', title: 'Probe' },
        settings: false,
        filePreview: { ...filePreview, service: 'missing' },
      },
    })),
    'manifest_file_preview_service_missing',
    'file preview referencing an unknown managed service',
  );
  // Core renders HTML and inline media itself. An app claiming one of those
  // would either be shadowed silently or would shadow a core feature.
  for (const reserved of ['.html', '.htm', '.png', '.mp4']) {
    rejects(
      () => validateCortexAppManifest(withFilePreview({
        surfaces: {
          window: { route: '/probe', title: 'Probe' },
          settings: false,
          filePreview: { ...filePreview, extensions: [reserved] },
        },
      })),
      'manifest_file_preview_extension_reserved',
      `file preview claiming the reserved extension "${reserved}"`,
    );
  }
  rejects(
    () => validateCortexAppManifest(withFilePreview({
      surfaces: {
        window: { route: '/probe', title: 'Probe' },
        settings: false,
        filePreview: { ...filePreview, extensions: ['.docx', '.docx'] },
      },
    })),
    'manifest_file_preview_duplicate',
    'file preview claiming the same extension twice',
  );
  // The manifest text and the matched value must be the same string, so neither
  // a missing dot nor an uppercase claim is silently normalised.
  for (const malformed of ['docx', '.DOCX', '.doc x', '.', '.toolongextension123']) {
    rejects(
      () => validateCortexAppManifest(withFilePreview({
        surfaces: {
          window: { route: '/probe', title: 'Probe' },
          settings: false,
          filePreview: { ...filePreview, extensions: [malformed] },
        },
      })),
      'manifest_invalid',
      `file preview claiming the malformed extension "${malformed}"`,
    );
  }
  rejects(
    () => validateCortexAppManifest(withFilePreview({
      surfaces: {
        window: { route: '/probe', title: 'Probe' },
        settings: false,
        filePreview: { ...filePreview, extensions: [] },
      },
    })),
    'manifest_file_preview_extensions',
    'file preview claiming nothing',
  );

  // The launch status comes from the app's service: untrusted, so bounded.
  assert(normalizeAppLaunchStatus({ state: 'done' }) === null, 'An unknown launch state is refused.');
  assert(normalizeAppLaunchStatus(['ready']) === null, 'A non-object launch status is refused.');
  const noisy = normalizeAppLaunchStatus({
    state: 'starting',
    message: `\u001b[31mred\u001b[0m${'x'.repeat(500)}`,
    log: [...Array.from({ length: 60 }, (_, i) => `line ${i}`), 7],
    expectedSeconds: 45,
  });
  assert(
    noisy && noisy.message.startsWith('[31mred') && noisy.message.length === 300
      && noisy.log.length === 40 && noisy.log[39] === 'line 59' && noisy.expectedSeconds === 45,
    'A launch status is stripped of control characters, capped, and keeps the newest log lines.',
  );
  assert(
    normalizeAppLaunchStatus({ state: 'ready', expectedSeconds: 9000 })?.expectedSeconds === null,
    'An implausible cold-start estimate is dropped.',
  );

  rejects(
    () => validateCortexAppManifest(withBase({
      subscriptions: { events: ['turn.completed'] },
      permissions: [],
    })),
    'manifest_event_permission_missing',
    'event subscription without events:read',
  );
  rejects(
    () => validateCortexAppManifest(withBase({
      surfaces: { window: { title: 'Bad', service: 'missing', openPath: '/api/open' }, settings: false },
    })),
    'manifest_window_service_missing',
    'managed window referencing an unknown service',
  );

  // Default-deny: a permission outside the closed set cannot be invented.
  rejects(
    () => validateCortexAppManifest(withBase({ permissions: ['filesystem:write'] })),
    'manifest_invalid',
    'unknown permission',
  );

  // An MCP entry must not smuggle environment into a process Cortex spawns.
  rejects(
    () => validateCortexAppManifest(withBase({
      surfaces: { settings: false, mcp: [{ name: 'x', transport: 'stdio', cmd: 'node', env: { PATH: '/tmp' } }] },
    })),
    'manifest_unknown_property',
    'MCP entry declaring env',
  );

  rejects(
    () => validateCortexAppManifest(withBase({ kind: 'app', run: {}, surfaces: { settings: false } })),
    'manifest_app_without_surface',
    'app with nothing to open',
  );

  // -------------------------------------------------------------------------
  // Paths derive from the id — no per-product constants.
  // -------------------------------------------------------------------------

  const paths = appPaths('openbot');
  assert(paths.root === path.join(process.env.CORTEX_APPS_ROOT!, 'openbot'), 'appRoot derives from the id.');
  // The DEFAULT root must not be the one the legacy installers already own.
  // GitNexus, CapForge, Comp CRM and cua-driver all live at `apps/<product>`,
  // and an engine that staged there would replace a live install's `current/`
  // before the uninstall path ever got a chance. Asked in a child process
  // because this file overrides CORTEX_APPS_ROOT for its own isolation, which
  // would hide exactly the mistake being guarded against.
  const defaultRoot = spawnSync(
    process.execPath,
    ['-e', "const p = require('./lib/appstore/paths.ts'); console.log(p.APPS_ROOT);"],
    { cwd: path.join(SCRIPT_DIR, '..'), encoding: 'utf8', env: { ...process.env, CORTEX_APPS_ROOT: '' } },
  ).stdout.trim();
  assert(defaultRoot !== '', 'The default engine root must be readable.');
  assert(
    !/[\\/]apps$/.test(defaultRoot),
    `The engine's default root must not be the legacy \`apps/\` directory. Saw: ${defaultRoot}`,
  );
  assert(
    !paths.data.startsWith(`${paths.current}${path.sep}`),
    'data/ must live outside current/, or replacing current/ on upgrade destroys user data.',
  );
  assert(paths.hostSocket.startsWith(`${paths.runtime}${path.sep}`), 'The host socket lives under runtime/.');

  for (const unsafe of ['../escape', 'a/b', '', 'Openbot', '.', 'x'.repeat(80)]) {
    rejects(() => appRoot(unsafe), 'invalid_app_id', `unsafe app id ${JSON.stringify(unsafe)}`);
  }

  rejects(
    () => resolveAppPath('openbot', '../../etc/passwd'),
    'path_escape',
    'manifest path escaping the install dir',
  );
  assert(
    resolveAppPath('openbot', 'mcp/server.mjs') === path.join(paths.current, 'mcp', 'server.mjs'),
    'A relative manifest path resolves inside current/.',
  );

  // -------------------------------------------------------------------------
  // Install state: one shape for every product.
  // -------------------------------------------------------------------------

  assert(readAppInstallState('openbot').status === 'absent', 'An uninstalled product reads as absent.');
  assert(absentAppInstallState('openbot').version === null, 'An absent product has no version.');

  const installed = writeAppInstallState('openbot', {
    status: 'installed',
    version: '0.1.0',
    manifestSha256: 'a'.repeat(64),
    strategy: 'docker-compose',
    installedAt: new Date().toISOString(),
    receiptPaths: [paths.current],
  });
  assert(installed.status === 'installed', 'The written state round-trips.');
  const reread = readAppInstallState('openbot');
  assert(reread.version === '0.1.0' && reread.strategy === 'docker-compose', 'The state persists across reads.');
  assert(reread.receiptPaths[0] === paths.current, 'The uninstall receipt persists.');

  assert(needsUpgrade(reread, 'b'.repeat(64)), 'A changed manifest digest means an upgrade is available.');
  assert(!needsUpgrade(reread, 'a'.repeat(64)), 'An unchanged manifest digest means no upgrade.');

  // A corrupt state file must not brick the Store card.
  fs.writeFileSync(paths.stateFile, '{ not json');
  assert(readAppInstallState('openbot').status === 'absent', 'A corrupt state file reads as absent.');

  // -------------------------------------------------------------------------
  // Remote catalog: this product opts into its own reserved listings.
  // -------------------------------------------------------------------------

  const { APP_STORE_LISTINGS_URL, appStoreListingsRequestUrl, fetchAppStoreCatalog } =
    await import('../lib/appstore');
  const { ACTIVE_PRODUCT_ID } = await import('../lib/product/profile');

  assert(
    appStoreListingsRequestUrl().includes(`include=${ACTIVE_PRODUCT_ID}`),
    'The catalog request must opt into this product; without it the host serves no reserved listing.',
  );
  assert(
    appStoreListingsRequestUrl('w3i').startsWith(`${APP_STORE_LISTINGS_URL}?`),
    'The opt-in is appended to the configured catalog URL so a local mock catalog still works.',
  );

  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({ listings: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await fetchAppStoreCatalog();
    assert(
      requestedUrl.includes(`include=${ACTIVE_PRODUCT_ID}`),
      'The catalog fetch carries the opt-in.',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  let retryAttempts = 0;
  globalThis.fetch = (async () => {
    retryAttempts += 1;
    return retryAttempts < 3
      ? new Response(null, { status: 503 })
      : new Response(JSON.stringify({ listings: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await fetchAppStoreCatalog();
    assert(retryAttempts === 3, 'The catalog retries two transient HTTP failures, then accepts the third response.');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const originalAbortTimeout = AbortSignal.timeout;
  const timeoutBudgets: number[] = [];
  let timeoutAttempts = 0;
  AbortSignal.timeout = ((milliseconds: number) => {
    timeoutBudgets.push(milliseconds);
    const controller = new AbortController();
    queueMicrotask(() => controller.abort(new DOMException('Timed out', 'TimeoutError')));
    return controller.signal;
  }) as typeof AbortSignal.timeout;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    timeoutAttempts += 1;
    const requestSignal = init?.signal;
    assert(requestSignal instanceof AbortSignal, 'The catalog fetch must carry its timeout signal.');
    return new Promise<Response>((_resolve, reject) => {
      const rejectAbort = () => reject(requestSignal.reason);
      if (requestSignal.aborted) rejectAbort();
      else requestSignal.addEventListener('abort', rejectAbort, { once: true });
    });
  }) as typeof fetch;
  let timedOut = false;
  try {
    await fetchAppStoreCatalog();
  } catch (error) {
    timedOut = error instanceof Error && error.message === 'App Store request timed out after 5 seconds.';
  } finally {
    globalThis.fetch = originalFetch;
    AbortSignal.timeout = originalAbortTimeout;
  }
  assert(timedOut, 'The catalog reports a bounded timeout after retries are exhausted.');
  assert(timeoutAttempts === 3, 'The catalog makes one initial request plus at most two retries.');
  assert(timeoutBudgets.length === 3 && timeoutBudgets.every((milliseconds) => milliseconds === 5_000), 'Every catalog attempt has a five-second timeout.');

  // A Finder artifact in the apps root must not break installs. This ran on the
  // way into EVERY install and threw `invalid_app_id` out of `appRoot`, so one
  // `.DS_Store` made the whole App Store uninstallable.
  const { conflictingInstalledMcpName } = await import('../lib/appstore/mcp-conflicts');
  fs.mkdirSync(process.env.CORTEX_APPS_ROOT!, { recursive: true });
  fs.writeFileSync(path.join(process.env.CORTEX_APPS_ROOT!, '.DS_Store'), 'junk');
  fs.mkdirSync(path.join(process.env.CORTEX_APPS_ROOT!, 'Not An Id'), { recursive: true });
  const incoming = validateCortexAppManifest(withBase({
    surfaces: { mcp: [{ name: 'probe-mcp', transport: 'stdio', cmd: 'node', args: ['mcp/server.mjs'] }], window: { route: '/probe', title: 'Probe' }, settings: false },
  }));
  assert(
    conflictingInstalledMcpName(incoming) === null,
    'A .DS_Store or a non-id directory in the apps root must be skipped, not thrown on — it blocks every install.',
  );

  // Renderer operations have two installed-state inputs: legacy settings and
  // the manifest package's disk-backed update snapshot. Both must reconcile
  // before a terminal progress bar is cleared, or uninstall remains visually
  // stuck until the card's manual refresh button is pressed.
  const appStorePanelSource = fs.readFileSync(
    path.join(SCRIPT_DIR, '..', 'components', 'appstore', 'AppStorePanel.tsx'),
    'utf8',
  );
  assert(
    /await onChange\(\);[\s\S]{0,700}await refreshUpdate\(product\.id\);[\s\S]{0,120}return true;/.test(appStorePanelSource),
    'Successful App Store operations must reconcile settings and disk-backed card state before completing.',
  );

  console.log('verify:appstore-core OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
