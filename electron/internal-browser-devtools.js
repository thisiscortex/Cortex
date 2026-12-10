const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');

const MAX_EVALUATE_SOURCE = 32 * 1024;
const MAX_JSON_BYTES = 256 * 1024;
const MAX_ACCESSIBILITY_NODES = 1000;
const MAX_STYLE_PROPERTIES = 64;
const MAX_UPLOAD_FILES = 10;
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const FILE_CHOOSER_TIMEOUT_MS = 5_000;
// Credential and key material is never uploadable, even from the workspace and
// even with approval: an approval prompt is exactly what an injected page wants.
// Mirrored for the pre-approval check in lib/internal-browser-upload-policy.ts.
const UPLOAD_DENIED_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.git', '.docker', '.kube', 'keychains']);
const UPLOAD_DENIED_NAME = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|keychain(?:-db)?))$/i;
const MAX_TRACE_MS = 30_000;
const MAX_HEAP_BYTES = 256 * 1024 * 1024;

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
    throw statusError('DevTools result exceeds the 256 KiB response limit.', 413);
  }
  return JSON.parse(serialized);
}

function targetPage(getPage, pageId) {
  const page = getPage(pageId);
  if (!page || page.webContents?.isDestroyed()) throw statusError('The requested browser page is unavailable.', 404);
  return page;
}

function safeWorkspaceFile(root, value) {
  if (!root || !path.isAbsolute(root) || typeof value !== 'string' || !value) {
    throw statusError('A workspace-rooted file path is required.', 400);
  }
  const candidate = path.resolve(root, value);
  assertUploadAllowed(path.relative(root, candidate), value);
  const entry = fs.lstatSync(candidate, { throwIfNoEntry: false });
  if (!entry) throw statusError(`Upload file was not found: ${value}`, 404);
  if (entry.isSymbolicLink()) throw statusError('Symbolic links cannot be uploaded.', 400);
  const realRoot = fs.realpathSync.native(root);
  const realFile = fs.realpathSync.native(candidate);
  if (!realFile.startsWith(`${realRoot}${path.sep}`)) throw statusError('File uploads must stay inside the session workspace.', 403);
  assertUploadAllowed(path.relative(realRoot, realFile), value);
  const stat = fs.statSync(realFile);
  if (!stat.isFile() || stat.isSymbolicLink()) throw statusError('Only regular workspace files can be uploaded.', 400);
  return { path: realFile, size: stat.size };
}

function assertUploadAllowed(workspaceRelativePath, requested) {
  const segments = workspaceRelativePath.split(path.sep).filter(Boolean);
  const name = segments.at(-1) || '';
  if (segments.some((segment) => UPLOAD_DENIED_SEGMENTS.has(segment.toLowerCase())) || UPLOAD_DENIED_NAME.test(name)) {
    throw statusError(`Credential or key files cannot be uploaded: ${requested}`, 403);
  }
}

function isFileInputNode(node) {
  if (String(node?.nodeName || '').toUpperCase() !== 'INPUT') return false;
  const attributes = Array.isArray(node.attributes) ? node.attributes : [];
  for (let index = 0; index < attributes.length; index += 2) {
    if (String(attributes[index]).toLowerCase() === 'type') return String(attributes[index + 1] || '').toLowerCase() === 'file';
  }
  return false;
}

function selectorFor(body) {
  const selector = typeof body.selector === 'string' ? body.selector.trim() : '';
  if (!selector || selector.length > 512) throw statusError('A CSS selector of at most 512 characters is required.', 400);
  return selector;
}

function createInternalBrowserDevtools({ getPage, ensureDebugger, storageDir }) {
  const emulationByOwner = new Map();
  let lease = null;
  let trace = null;

  function acquire(owner) {
    const now = Date.now();
    if (lease && lease.owner !== owner && now - lease.touchedAt < 60_000) {
      throw statusError('Another session is using stateful Cortex Browser DevTools.', 409, 'CORTEX_BROWSER_DEVTOOLS_BUSY');
    }
    if (lease?.timer) clearTimeout(lease.timer);
    lease = {
      owner,
      touchedAt: now,
      timer: setTimeout(() => { void cleanup(owner); }, 60_000),
    };
  }

  function release(owner) {
    if (lease?.owner === owner) {
      if (lease.timer) clearTimeout(lease.timer);
      lease = null;
    }
  }

  async function debuggerFor(page) {
    ensureDebugger(page);
    if (!page.debuggerAttached || !page.webContents.debugger.isAttached()) {
      throw statusError('Cortex Browser DevTools detached. Close native DevTools and retry.', 409, 'CORTEX_BROWSER_DEVTOOLS_DETACHED');
    }
    return page.webContents.debugger;
  }

  async function read(body) {
    const page = targetPage(getPage, body.pageId);
    const kind = String(body.kind || '');
    const dbg = await debuggerFor(page);
    if (kind === 'accessibility') {
      const result = await dbg.sendCommand('Accessibility.getFullAXTree');
      const nodes = Array.isArray(result.nodes) ? result.nodes.slice(0, MAX_ACCESSIBILITY_NODES) : [];
      return { pageId: page.id, truncated: Array.isArray(result.nodes) && result.nodes.length > nodes.length, nodes };
    }
    if (kind === 'computed-style') {
      const selector = selectorFor(body);
      const properties = Array.isArray(body.properties)
        ? body.properties.filter((entry) => typeof entry === 'string' && entry.length <= 120).slice(0, MAX_STYLE_PROPERTIES)
        : [];
      const result = await page.webContents.executeJavaScript(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return { found: false };
        const computed = getComputedStyle(element);
        const names = ${JSON.stringify(properties)};
        const styles = Object.fromEntries((names.length ? names : ['display', 'visibility', 'position', 'width', 'height', 'color', 'background-color'])
          .map((name) => [name, computed.getPropertyValue(name)]));
        return { found: true, styles };
      })()`, true);
      return { pageId: page.id, ...jsonValue(result) };
    }
    if (kind === 'metrics') {
      const result = await dbg.sendCommand('Performance.getMetrics');
      return { pageId: page.id, metrics: result.metrics || [] };
    }
    throw statusError('Unsupported DevTools read kind.', 400);
  }

  async function evaluate(body, owner) {
    acquire(owner);
    const page = targetPage(getPage, body.pageId);
    const source = typeof body.functionDeclaration === 'string' ? body.functionDeclaration : '';
    const args = Array.isArray(body.arguments) ? body.arguments : [];
    if (!source || source.length > MAX_EVALUATE_SOURCE) throw statusError('functionDeclaration must be 1–32768 characters.', 400);
    const result = await page.webContents.executeJavaScript(`(${source})(...${JSON.stringify(jsonValue(args))})`, true);
    return { pageId: page.id, value: jsonValue(result) };
  }

  async function emulate(body, owner) {
    const page = targetPage(getPage, body.pageId);
    const dbg = await debuggerFor(page);
    if (body.reset === true) {
      await resetEmulation(page, dbg, owner);
      return { pageId: page.id, reset: true };
    }
    acquire(owner);
    const commands = [];
    if (body.cpuRate !== undefined) {
      const rate = Number(body.cpuRate);
      if (!Number.isFinite(rate) || rate < 1 || rate > 20) throw statusError('cpuRate must be between 1 and 20.', 400);
      commands.push(dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate }));
    }
    if (body.geolocation !== undefined) {
      const location = body.geolocation;
      if (!location || typeof location !== 'object') throw statusError('geolocation must be an object.', 400);
      const latitude = Number(location.latitude);
      const longitude = Number(location.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        throw statusError('Invalid geolocation.', 400);
      }
      commands.push(dbg.sendCommand('Emulation.setGeolocationOverride', { latitude, longitude, accuracy: 100 }));
    }
    if (body.userAgent !== undefined) {
      const userAgent = String(body.userAgent);
      if (userAgent.length > 1024) throw statusError('userAgent must be at most 1024 characters.', 400);
      commands.push(dbg.sendCommand('Network.setUserAgentOverride', { userAgent }));
    }
    if (body.colorScheme !== undefined) {
      const value = String(body.colorScheme);
      if (!['dark', 'light', 'auto'].includes(value)) throw statusError('colorScheme must be dark, light, or auto.', 400);
      commands.push(dbg.sendCommand('Emulation.setEmulatedMedia', { features: value === 'auto' ? [] : [{ name: 'prefers-color-scheme', value }] }));
    }
    if (body.viewport !== undefined) {
      const viewport = body.viewport;
      if (!viewport || typeof viewport !== 'object') throw statusError('viewport must be an object.', 400);
      const width = Math.round(Number(viewport.width));
      const height = Math.round(Number(viewport.height));
      const deviceScaleFactor = Number(viewport.deviceScaleFactor ?? 1);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 100 || width > 3840 || height < 100 || height > 2160 || !Number.isFinite(deviceScaleFactor) || deviceScaleFactor < 0.5 || deviceScaleFactor > 4) {
        throw statusError('Invalid viewport.', 400);
      }
      commands.push(dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor, mobile: viewport.mobile === true,
      }));
      commands.push(dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: viewport.touch === true }));
    }
    if (body.extraHeaders !== undefined) {
      if (!body.extraHeaders || typeof body.extraHeaders !== 'object' || Array.isArray(body.extraHeaders)) throw statusError('extraHeaders must be an object.', 400);
      const entries = Object.entries(body.extraHeaders).slice(0, 32);
      if (entries.some(([name, value]) => name.length > 120 || typeof value !== 'string' || value.length > 2048)) throw statusError('Invalid extraHeaders.', 400);
      commands.push(dbg.sendCommand('Network.setExtraHTTPHeaders', { headers: Object.fromEntries(entries) }));
    }
    await Promise.all(commands);
    emulationByOwner.set(owner, { pageId: page.id });
    return { pageId: page.id, applied: true };
  }

  async function resetEmulation(page, dbg, owner) {
    await Promise.allSettled([
      dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate: 1 }),
      dbg.sendCommand('Emulation.clearGeolocationOverride'),
      dbg.sendCommand('Network.setUserAgentOverride', { userAgent: '' }),
      dbg.sendCommand('Emulation.setEmulatedMedia', { features: [] }),
      dbg.sendCommand('Emulation.clearDeviceMetricsOverride'),
      dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false }),
      dbg.sendCommand('Network.setExtraHTTPHeaders', { headers: {} }),
    ]);
    if (emulationByOwner.get(owner)?.pageId === page.id) emulationByOwner.delete(owner);
    release(owner);
  }

  async function profile(body, owner) {
    const action = String(body.action || '');
    const page = targetPage(getPage, body.pageId);
    const dbg = await debuggerFor(page);
    if (action === 'metrics') return { pageId: page.id, ...(await read({ ...body, kind: 'metrics' })) };
    if (action === 'trace-start') {
      acquire(owner);
      if (trace) throw statusError('A Cortex Browser performance trace is already running.', 409);
      const traceId = randomUUID();
      const chunks = [];
      let completeTrace;
      const completed = new Promise((resolve) => { completeTrace = resolve; });
      const listener = (_event, method, params) => {
        if (method === 'Tracing.dataCollected' && Array.isArray(params.value)) chunks.push(...params.value);
        if (method === 'Tracing.tracingComplete') completeTrace();
      };
      dbg.on('message', listener);
      await dbg.sendCommand('Tracing.start', { categories: 'devtools.timeline,blink.user_timing,v8.execute', transferMode: 'ReportEvents' });
      const timer = setTimeout(() => { void dbg.sendCommand('Tracing.end').catch(() => {}); }, MAX_TRACE_MS);
      trace = { id: traceId, pageId: page.id, owner, startedAt: Date.now(), chunks, dbg, listener, completed, timer };
      return { pageId: page.id, traceId, started: true };
    }
    if (action === 'trace-stop') {
      if (!trace || trace.owner !== owner || trace.pageId !== page.id) throw statusError('No trace is active for this DevTools session.', 409);
      await trace.dbg.sendCommand('Tracing.end');
      await Promise.race([trace.completed, new Promise((resolve) => setTimeout(resolve, 5_000))]);
      trace.dbg.removeListener('message', trace.listener);
      clearTimeout(trace.timer);
      const completed = trace;
      trace = null;
      release(owner);
      return { pageId: page.id, traceId: completed.id, durationMs: Date.now() - completed.startedAt, eventCount: completed.chunks.length };
    }
    if (action === 'heap-snapshot') {
      acquire(owner);
      const outputDir = storageDir ? path.join(storageDir, 'browser-devtools') : path.join(os.tmpdir(), 'cortex-browser-devtools');
      fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
      const output = path.join(outputDir, `${Date.now()}-${randomUUID()}.heapsnapshot`);
      let bytes = 0;
      const stream = fs.createWriteStream(output, { mode: 0o600 });
      const listener = (_event, method, params) => {
        if (method !== 'HeapProfiler.addHeapSnapshotChunk') return;
        const chunk = String(params.chunk || '');
        bytes += Buffer.byteLength(chunk);
        if (bytes <= MAX_HEAP_BYTES) stream.write(chunk);
      };
      dbg.on('message', listener);
      try {
        await dbg.sendCommand('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      } finally {
        dbg.removeListener('message', listener);
        await new Promise((resolve, reject) => {
          stream.once('error', reject);
          stream.end(resolve);
        });
      }
      if (bytes > MAX_HEAP_BYTES) {
        fs.rmSync(output, { force: true });
        throw statusError('Heap snapshot exceeded the 256 MiB limit.', 413);
      }
      release(owner);
      return { pageId: page.id, artifactPath: output, bytes };
    }
    throw statusError('Unsupported DevTools profile action.', 400);
  }

  async function fillForm(body, owner) {
    acquire(owner);
    const page = targetPage(getPage, body.pageId);
    const fields = Array.isArray(body.fields) ? body.fields : [];
    if (!fields.length || fields.length > 32) throw statusError('fill-form requires 1–32 fields.', 400);
    for (const field of fields) {
      if (!field || typeof field !== 'object' || typeof field.selector !== 'string' || typeof field.value !== 'string' || field.selector.length > 512 || field.value.length > 2000) {
        throw statusError('Invalid fill-form field.', 400);
      }
    }
    const result = await page.webContents.executeJavaScript(`(() => {
      const fields = ${JSON.stringify(fields)};
      for (const field of fields) {
        const element = document.querySelector(field.selector);
        if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) return { ok: false, selector: field.selector };
        element.focus(); element.value = field.value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return { ok: true };
    })()`, true);
    return { pageId: page.id, ...jsonValue(result) };
  }

  // Sets files on the target. A file input is filled directly. Any other target
  // (an "Upload" button, an avatar, a drop zone) is clicked with the page's
  // file chooser intercepted, so the input it opens is filled without the
  // native dialog ever appearing. `target` is {selector, matchIndex} or null
  // for a coordinate; `click` performs the host click on that same target.
  async function uploadFile(body, owner, { target, click } = {}) {
    acquire(owner);
    const page = targetPage(getPage, body.pageId);
    const definition = target === undefined ? { selector: selectorFor(body), matchIndex: 0 } : target;
    const files = Array.isArray(body.files) ? body.files : [];
    if (!files.length || files.length > MAX_UPLOAD_FILES) throw statusError(`upload-file requires 1–${MAX_UPLOAD_FILES} files.`, 400);
    const resolved = files.map((file) => safeWorkspaceFile(body.workspaceRoot, file));
    if (resolved.reduce((total, file) => total + file.size, 0) > MAX_UPLOAD_BYTES) throw statusError('Upload files exceed the 50 MiB limit.', 413);
    const paths = resolved.map((file) => file.path);
    const dbg = await debuggerFor(page);
    if (definition?.selector) {
      const { result, exceptionDetails } = await dbg.sendCommand('Runtime.evaluate', {
        expression: `document.querySelectorAll(${JSON.stringify(definition.selector)})[${Number(definition.matchIndex) || 0}] || null`,
        returnByValue: false,
      });
      if (exceptionDetails) throw statusError('selector is not valid CSS', 400);
      if (!result?.objectId) throw statusError('Upload element was not found.', 404);
      try {
        const { node } = await dbg.sendCommand('DOM.describeNode', { objectId: result.objectId });
        if (isFileInputNode(node)) {
          await dbg.sendCommand('DOM.setFileInputFiles', { files: paths, objectId: result.objectId });
          return { pageId: page.id, uploaded: paths.length, via: 'input' };
        }
      } finally {
        dbg.sendCommand('Runtime.releaseObject', { objectId: result.objectId }).catch(() => {});
      }
    }
    if (typeof click !== 'function') throw statusError('Upload target must be an <input type="file"> element.', 400);
    await uploadThroughFileChooser(dbg, click, paths);
    return { pageId: page.id, uploaded: paths.length, via: 'file-chooser' };
  }

  async function uploadThroughFileChooser(dbg, click, paths) {
    let onMessage = null;
    let timer = null;
    const opened = new Promise((resolve) => {
      onMessage = (_event, method, params) => {
        if (method === 'Page.fileChooserOpened') resolve(params || {});
      };
      dbg.on('message', onMessage);
      timer = setTimeout(() => resolve(null), FILE_CHOOSER_TIMEOUT_MS);
    });
    try {
      await dbg.sendCommand('Page.enable');
      await dbg.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true });
      await click();
      const chooser = await opened;
      if (!chooser) {
        throw statusError('Clicking the target did not open a file chooser. Target the <input type="file"> or the control that opens it.', 409);
      }
      if (!chooser.backendNodeId) throw statusError('The file chooser has no input element to fill.', 409);
      if (chooser.mode === 'selectSingle' && paths.length > 1) {
        throw statusError('This file chooser accepts a single file.', 400);
      }
      await dbg.sendCommand('DOM.setFileInputFiles', { files: paths, backendNodeId: chooser.backendNodeId });
    } finally {
      clearTimeout(timer);
      dbg.removeListener('message', onMessage);
      await dbg.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
    }
  }

  async function handleDialog(body, owner) {
    acquire(owner);
    const page = targetPage(getPage, body.pageId);
    const dbg = await debuggerFor(page);
    await dbg.sendCommand('Page.handleJavaScriptDialog', {
      accept: body.accept === true,
      ...(typeof body.promptText === 'string' && body.promptText.length <= 2000 ? { promptText: body.promptText } : {}),
    });
    return { pageId: page.id, handled: true };
  }

  async function cleanup(owner) {
    const item = emulationByOwner.get(owner);
    if (item) {
      try {
        const page = targetPage(getPage, item.pageId);
        const dbg = await debuggerFor(page);
        await resetEmulation(page, dbg, owner);
      } catch { emulationByOwner.delete(owner); }
    }
      if (trace?.owner === owner) {
      try { await trace.dbg.sendCommand('Tracing.end'); } catch { /* best effort */ }
      trace.dbg.removeListener('message', trace.listener);
      clearTimeout(trace.timer);
      trace = null;
    }
    release(owner);
  }

  async function cleanupAll() {
    const owners = [...emulationByOwner.keys()];
    for (const owner of owners) await cleanup(owner);
    if (trace) {
      try { await trace.dbg.sendCommand('Tracing.end'); } catch { /* detached traces are already terminal */ }
      trace.dbg.removeListener('message', trace.listener);
      clearTimeout(trace.timer);
      trace = null;
    }
    lease = null;
  }

  return { read, evaluate, emulate, profile, fillForm, uploadFile, handleDialog, cleanup, cleanupAll };
}

module.exports = { createInternalBrowserDevtools };
