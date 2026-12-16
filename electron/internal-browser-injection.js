// Agent script/CSS injection for the Cortex Internal Browser.
//
// One-shot `run` executes an approved script in a page. `register` keeps an
// approved script or stylesheet applied to every matching document of every
// ordinary (non-background) page, including pages opened later, until it is
// removed, expires, or the app quits. Registrations are memory-only.
//
// Timing:
//   document-end   (default) re-applied on each `dom-ready` by the main process;
//                  independent of the page debugger.
//   document-start CDP Page.addScriptToEvaluateOnNewDocument. Lost while the
//                  page debugger is detached (native DevTools open, Discord
//                  login pages); re-registered when it attaches again.
//
// Only http(s) documents are eligible: extension, wallet and internal pages
// never receive agent code, and executeJavaScript can hang on extension pages.

const { createHash, randomUUID } = require('crypto');
const { normalizeBridgeConfig } = require('./internal-browser-bridge-policy');
const { bridgePreludeCode } = require('./internal-browser-agent-bridge');

const INJECTION_ISOLATED_WORLD_ID = 1005;
// Bridge registrations each get a private isolated world so neither the page
// nor another session's injection can read or forge their request queue.
const BRIDGE_WORLD_ID_BASE = 2000;
const BRIDGE_WORLD_ID_SPAN = 1000;
const INJECTION_CDP_WORLD_NAME = 'cortex-agent-injection';
const MAX_SCRIPT_SOURCE = 32 * 1024;
const MAX_CSS_SOURCE = 64 * 1024;
const MAX_JSON_BYTES = 256 * 1024;
const MAX_REGISTRATIONS_PER_OWNER = 16;
const MAX_REGISTRATIONS_TOTAL = 64;
const RUN_TIMEOUT_MS = 10_000;
const DEFAULT_TTL_MINUTES = 12 * 60;
const MAX_TTL_MINUTES = 24 * 60;
const MAX_URL_PATTERN = 512;

function statusError(message, status = 400, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function jsonValue(value) {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return null;
  if (Buffer.byteLength(serialized) > MAX_JSON_BYTES) {
    throw statusError('Injection result exceeds the 256 KiB response limit.', 413);
  }
  return JSON.parse(serialized);
}

function sourceDigest(source) {
  return createHash('sha256').update(source).digest('hex');
}

function escapeRegExp(value) {
  return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

// `scheme://host/path` with `*` wildcards, e.g. `https://*.example.com/app/*`.
// The host must name a site: a match-all host is rejected so one approval can
// never cover every signed-in page.
function compileUrlPattern(value) {
  const pattern = typeof value === 'string' ? value.trim() : '';
  if (!pattern || pattern.length > MAX_URL_PATTERN) {
    throw statusError(`urlPattern is required (at most ${MAX_URL_PATTERN} characters).`, 400);
  }
  const match = /^(\*|https?):\/\/([^/]+)(\/.*)?$/.exec(pattern);
  if (!match) throw statusError('urlPattern must look like https://example.com/* or *://*.example.com/path/*.', 400);
  const [, scheme, host, pathPart = '/*'] = match;
  if (!/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i.test(host)) {
    throw statusError('urlPattern host must name a site (a leading *. subdomain wildcard is allowed).', 400);
  }
  // `*.com` would cover a whole top-level domain; a wildcard needs a named site.
  if (host.startsWith('*.') && !host.slice(2).replace(/:\d+$/, '').includes('.')) {
    throw statusError('A *. wildcard must be followed by a site such as *.example.com.', 400);
  }
  const schemeRe = scheme === '*' ? 'https?' : scheme;
  const hostRe = host.startsWith('*.')
    ? `(?:[^/:]+\\.)?${escapeRegExp(host.slice(2))}`
    : escapeRegExp(host);
  const pathRe = pathPart.split('*').map(escapeRegExp).join('.*');
  return { pattern, regex: new RegExp(`^${schemeRe}://${hostRe}${pathRe}$`, 'i') };
}

function isEligibleUrl(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

function normalizeWorld(value) {
  if (value === undefined) return 'isolated';
  if (value === 'isolated' || value === 'main') return value;
  throw statusError('world must be isolated or main.', 400);
}

function normalizeRunAt(value) {
  if (value === undefined) return 'document-end';
  if (value === 'document-end' || value === 'document-start') return value;
  throw statusError('runAt must be document-end or document-start.', 400);
}

function requiredSource(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw statusError(`${label} must be 1–${max} characters.`, 400);
  }
  return value;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// Scripts are wrapped as an async function body (with a URL guard for
// persistent ones). Compiling the source on its own — without running it —
// proves it is a self-contained body, so it cannot close the wrapper early and
// escape the guard, and a syntax error is reported before approval is spent.
function requiredScriptBody(value) {
  const source = requiredSource(value, MAX_SCRIPT_SOURCE, 'source');
  try {
    // eslint-disable-next-line no-new
    new AsyncFunction(source);
  } catch (error) {
    throw statusError(`source is not a valid async function body: ${error.message}`, 400, 'CORTEX_BROWSER_INJECT_SYNTAX');
  }
  return source;
}

function ttlMinutes(value) {
  if (value === undefined) return DEFAULT_TTL_MINUTES;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TTL_MINUTES) {
    throw statusError(`ttlMinutes must be an integer between 1 and ${MAX_TTL_MINUTES}.`, 400);
  }
  return minutes;
}

// The async body runs once per document; a second dom-ready or a reattached
// CDP registration in the same document is a no-op.
function persistentScriptCode(registration) {
  const key = `__cortexAgentInjection_${registration.id}`;
  const prelude = registration.bridge ? bridgePreludeCode() : '';
  return `(() => {
  if (!${registration.regex}.test(location.href)) return;
  if (globalThis[${JSON.stringify(key)}]) return;
  Object.defineProperty(globalThis, ${JSON.stringify(key)}, { value: true });
  (async () => {
${prelude}${registration.source}
  })().catch((error) => console.error('[Cortex injection ${registration.id}]', error));
})();`;
}

function runScriptCode(source) {
  return `(async () => {
${source}
})()`;
}

function withTimeout(promise, ms, message, code) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(statusError(message, 504, code)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function executeInWorld(webContents, world, code, worldId = INJECTION_ISOLATED_WORLD_ID) {
  return world === 'main'
    ? webContents.executeJavaScript(code, false)
    : webContents.executeJavaScriptInIsolatedWorld(worldId, [{ code }], false);
}

function executeInEntryWorld(entry, webContents, code) {
  return executeInWorld(webContents, entry.world, code, entry.worldId);
}

function requiredBridgeTarget(value) {
  const target = value && typeof value === 'object' ? value : null;
  const valid = target
    && ['provider', 'slug', 'sessionId', 'uploadsDir'].every((key) => typeof target[key] === 'string' && target[key]);
  if (!valid) {
    throw statusError('The session bridge needs a resolved target session; send another message in this chat first.', 409, 'CORTEX_BROWSER_BRIDGE_TARGET');
  }
  return {
    provider: target.provider,
    slug: target.slug,
    sessionId: target.sessionId,
    uploadsDir: target.uploadsDir,
  };
}

function createInternalBrowserInjection({
  getPage,
  getPages,
  recordConsole = () => {},
  now = () => Date.now(),
  runTimeoutMs = RUN_TIMEOUT_MS,
  agentBridge = null,
}) {
  const registrations = new Map();
  let nextBridgeWorld = 0;
  // page.id -> Map(registrationId -> CDP identifier)
  const cdpIdentifiers = new Map();
  // page.id -> Map(registrationId -> insertCSS key)
  const cssKeys = new Map();

  function eligiblePages() {
    return getPages().filter((page) => !page.background && page.webContents && !page.webContents.isDestroyed());
  }

  function targetPage(pageId) {
    const page = getPage(pageId);
    if (!page || !page.webContents || page.webContents.isDestroyed()) {
      throw statusError('The requested browser page is unavailable.', 404);
    }
    if (page.background) throw statusError('Background provider pages cannot receive injected scripts.', 403);
    return page;
  }

  function pageMap(store, page) {
    let map = store.get(page.id);
    if (!map) {
      map = new Map();
      store.set(page.id, map);
    }
    return map;
  }

  function ownerRegistrations(owner) {
    return [...registrations.values()].filter((entry) => entry.owner === owner);
  }

  function publicRegistration(entry) {
    const pages = eligiblePages();
    const suspendedPages = entry.runAt === 'document-start'
      ? pages.filter((page) => !pageMap(cdpIdentifiers, page).has(entry.id)).length
      : 0;
    return {
      injectionId: entry.id,
      kind: entry.kind,
      runAt: entry.runAt,
      world: entry.world,
      urlPattern: entry.pattern,
      sha256: entry.digest,
      bytes: Buffer.byteLength(entry.source),
      createdAt: new Date(entry.createdAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      appliedCount: entry.appliedCount,
      ...(suspendedPages ? { suspendedPages } : {}),
      ...(entry.bridge && agentBridge ? { bridge: agentBridge.publicStatus(entry.id) } : {}),
      ...(entry.lastError ? { lastError: entry.lastError } : {}),
    };
  }

  function recordFailure(entry, page, error) {
    entry.lastError = String(error?.message || error).slice(0, 500);
    recordConsole(page, 'warning', `Cortex injection ${entry.id} failed: ${entry.lastError}`);
  }

  async function applyDomReady(entry, page) {
    const webContents = page.webContents;
    const url = webContents.getURL();
    if (!isEligibleUrl(url) || !entry.regex.test(url)) return;
    try {
      if (entry.kind === 'css') {
        const keys = pageMap(cssKeys, page);
        const previous = keys.get(entry.id);
        if (previous) await webContents.removeInsertedCSS(previous).catch(() => {});
        keys.set(entry.id, await webContents.insertCSS(entry.source));
      } else {
        await withTimeout(
          executeInEntryWorld(entry, webContents, persistentScriptCode(entry)),
          runTimeoutMs,
          'Injected script did not finish its synchronous setup in time.',
          'CORTEX_BROWSER_INJECT_TIMEOUT',
        );
      }
      entry.appliedCount += 1;
      entry.lastError = undefined;
    } catch (error) {
      recordFailure(entry, page, error);
    }
  }

  async function addDocumentStart(entry, page) {
    const webContents = page.webContents;
    const dbg = webContents.debugger;
    if (!page.debuggerAttached || !dbg.isAttached()) return;
    const identifiers = pageMap(cdpIdentifiers, page);
    if (identifiers.has(entry.id)) return;
    try {
      const result = await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source: persistentScriptCode(entry),
        ...(entry.world === 'isolated' ? { worldName: INJECTION_CDP_WORLD_NAME } : {}),
        runImmediately: true,
      });
      if (!registrations.has(entry.id)) {
        await dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: result.identifier }).catch(() => {});
        return;
      }
      identifiers.set(entry.id, result.identifier);
      entry.appliedCount += 1;
      entry.lastError = undefined;
    } catch (error) {
      recordFailure(entry, page, error);
    }
  }

  async function detachEntryFromPage(entry, page) {
    const webContents = page.webContents;
    if (!webContents || webContents.isDestroyed()) return;
    const identifier = cdpIdentifiers.get(page.id)?.get(entry.id);
    if (identifier !== undefined) {
      cdpIdentifiers.get(page.id).delete(entry.id);
      if (webContents.debugger.isAttached()) {
        await webContents.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {});
      }
    }
    const cssKey = cssKeys.get(page.id)?.get(entry.id);
    if (cssKey) {
      cssKeys.get(page.id).delete(entry.id);
      await webContents.removeInsertedCSS(cssKey).catch(() => {});
    }
  }

  function allocateBridgeWorld() {
    const used = new Set([...registrations.values()].map((entry) => entry.worldId));
    for (let attempt = 0; attempt < BRIDGE_WORLD_ID_SPAN; attempt += 1) {
      const worldId = BRIDGE_WORLD_ID_BASE + (nextBridgeWorld++ % BRIDGE_WORLD_ID_SPAN);
      if (!used.has(worldId)) return worldId;
    }
    throw statusError('No isolated world is available for another session bridge.', 409, 'CORTEX_BROWSER_INJECT_LIMIT');
  }

  async function removeEntry(entry) {
    registrations.delete(entry.id);
    clearTimeout(entry.timer);
    if (entry.bridge && agentBridge) await agentBridge.detach(entry, getPages());
    await Promise.all(getPages().map((page) => detachEntryFromPage(entry, page)));
  }

  function target(body) {
    const page = targetPage(typeof body.pageId === 'string' ? body.pageId : undefined);
    const url = page.webContents.getURL();
    if (!isEligibleUrl(url)) throw statusError('Scripts can only be injected into http(s) pages.', 409);
    return { pageId: page.id, origin: new URL(url).origin };
  }

  async function run(body) {
    const page = targetPage(typeof body.pageId === 'string' ? body.pageId : undefined);
    const source = requiredScriptBody(body.source);
    const world = normalizeWorld(body.world);
    const url = page.webContents.getURL();
    if (!isEligibleUrl(url)) throw statusError('Scripts can only be injected into http(s) pages.', 409);
    const origin = new URL(url).origin;
    if (body.__cortexApprovedOrigin !== undefined && body.__cortexApprovedOrigin !== origin) {
      throw statusError('Browser origin changed after approval. Retry on the new page.', 409);
    }
    // Electron may defer execution until navigation finishes.
    const code = `if (location.origin !== ${JSON.stringify(origin)}) throw new Error("Browser origin changed");
${runScriptCode(source)}`;
    const value = await withTimeout(
      executeInWorld(page.webContents, world, code),
      runTimeoutMs,
      `Injected script did not finish within ${Math.round(runTimeoutMs / 1000)} seconds.`,
      'CORTEX_BROWSER_INJECT_TIMEOUT',
    );
    return { pageId: page.id, url, world, value: jsonValue(value) };
  }

  async function register(body, owner, kind) {
    if (!owner) throw statusError('Injection owner is unavailable.', 403);
    const source = kind === 'css'
      ? requiredSource(body.css, MAX_CSS_SOURCE, 'css')
      : requiredScriptBody(body.source);
    const { pattern, regex } = compileUrlPattern(body.urlPattern);
    const runAt = kind === 'css' ? 'document-end' : normalizeRunAt(body.runAt);
    const world = kind === 'css' ? 'main' : normalizeWorld(body.world);
    const ttl = ttlMinutes(body.ttlMinutes);
    let bridge = null;
    let bridgeTarget = null;
    if (body.bridge !== undefined) {
      if (kind !== 'script') throw statusError('bridge is only available for script registrations.', 400);
      if (!agentBridge) throw statusError('The session bridge is unavailable in this build.', 501);
      if (world !== 'isolated' || runAt !== 'document-end') {
        throw statusError('A session bridge script must use world "isolated" and runAt "document-end".', 400);
      }
      try {
        bridge = normalizeBridgeConfig(body.bridge);
      } catch (error) {
        throw statusError(error.message, 400, error.code);
      }
      bridgeTarget = requiredBridgeTarget(body.__cortexBridgeTarget);
    }
    if (ownerRegistrations(owner).length >= MAX_REGISTRATIONS_PER_OWNER) {
      throw statusError(`At most ${MAX_REGISTRATIONS_PER_OWNER} injections per session. Remove one first.`, 409, 'CORTEX_BROWSER_INJECT_LIMIT');
    }
    if (registrations.size >= MAX_REGISTRATIONS_TOTAL) {
      throw statusError('The Cortex Browser injection limit is reached.', 409, 'CORTEX_BROWSER_INJECT_LIMIT');
    }
    const createdAt = now();
    const entry = {
      id: `inj_${randomUUID().replaceAll('-', '').slice(0, 16)}`,
      owner,
      kind,
      source,
      digest: sourceDigest(source),
      pattern,
      regex,
      runAt,
      world,
      worldId: bridge ? allocateBridgeWorld() : INJECTION_ISOLATED_WORLD_ID,
      bridge,
      bridgeTarget,
      createdAt,
      expiresAt: createdAt + ttl * 60_000,
      appliedCount: 0,
      lastError: undefined,
      timer: null,
    };
    entry.timer = setTimeout(() => { void removeEntry(entry); }, ttl * 60_000);
    entry.timer.unref?.();
    registrations.set(entry.id, entry);
    if (bridge) agentBridge.attach(entry);
    // Apply to documents that are already open, not only future navigations.
    await Promise.all(eligiblePages().map((page) => (
      entry.runAt === 'document-start' ? addDocumentStart(entry, page) : applyDomReady(entry, page)
    )));
    return { registered: true, ...publicRegistration(entry) };
  }

  function list(owner) {
    return { injections: ownerRegistrations(owner).map(publicRegistration) };
  }

  async function remove(body, owner) {
    const all = body.all === true;
    const id = typeof body.injectionId === 'string' ? body.injectionId : '';
    if (!all && !id) throw statusError('injectionId or all:true is required.', 400);
    const targets = ownerRegistrations(owner).filter((entry) => all || entry.id === id);
    if (!all && !targets.length) throw statusError('That injection does not exist for this session.', 404);
    for (const entry of targets) await removeEntry(entry);
    return { removed: targets.map((entry) => entry.id) };
  }

  // Page lifecycle hooks, called by internal-browser-main.js.
  function wirePage(page) {
    if (page.background) return;
    page.webContents.on('dom-ready', () => {
      for (const entry of registrations.values()) {
        if (entry.runAt === 'document-end') void applyDomReady(entry, page);
      }
    });
    page.webContents.on('did-navigate', () => {
      // insertCSS keys die with their document (main-frame, cross-document).
      cssKeys.get(page.id)?.clear();
    });
    page.webContents.once('destroyed', () => {
      cdpIdentifiers.delete(page.id);
      cssKeys.delete(page.id);
    });
  }

  function onDebuggerAttached(page) {
    if (page.background) return;
    for (const entry of registrations.values()) {
      if (entry.runAt === 'document-start') void addDocumentStart(entry, page);
    }
  }

  function onDebuggerDetached(page) {
    // CDP registrations belong to the detached debugger session.
    cdpIdentifiers.delete(page.id);
  }

  return { target, run, register, list, remove, wirePage, onDebuggerAttached, onDebuggerDetached };
}

module.exports = {
  createInternalBrowserInjection,
  executeInEntryWorld,
  __injectionTestUtils: { compileUrlPattern, persistentScriptCode, isEligibleUrl, requiredScriptBody },
};
