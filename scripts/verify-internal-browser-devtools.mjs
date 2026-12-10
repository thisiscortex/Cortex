import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createInternalBrowserDevtools } = require('../electron/internal-browser-devtools.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-browser-devtools-'));
const workspace = path.join(root, 'workspace');
fs.mkdirSync(workspace, { recursive: true });
const upload = path.join(workspace, 'fixture.txt');
fs.writeFileSync(upload, 'fixture');

try {
  const sent = [];
  const debuggerMock = new EventEmitter();
  debuggerMock.isAttached = () => true;
  debuggerMock.sendCommand = async (method, params = {}) => {
    sent.push({ method, params });
    if (method === 'Accessibility.getFullAXTree') return { nodes: [{ nodeId: '1', role: { value: 'button' } }] };
    if (method === 'Performance.getMetrics') return { metrics: [{ name: 'JSHeapUsedSize', value: 42 }] };
    if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (method === 'DOM.querySelector') return { nodeId: 7 };
    if (method === 'Runtime.evaluate') {
      if (params.expression.includes('"missing"')) return { result: { type: 'object', subtype: 'null' } };
      return { result: { objectId: params.expression.includes('"button"') ? 'obj-button' : 'obj-input' } };
    }
    if (method === 'DOM.describeNode') {
      return params.objectId === 'obj-button'
        ? { node: { nodeName: 'BUTTON', attributes: [] } }
        : { node: { nodeName: 'INPUT', attributes: ['name', 'gallery', 'type', 'file'] } };
    }
    if (method === 'HeapProfiler.takeHeapSnapshot') debuggerMock.emit('message', {}, 'HeapProfiler.addHeapSnapshotChunk', { chunk: '{"snapshot":true}' });
    if (method === 'Tracing.end') {
      debuggerMock.emit('message', {}, 'Tracing.dataCollected', { value: [{ name: 'RunTask' }] });
      debuggerMock.emit('message', {}, 'Tracing.tracingComplete', {});
    }
    return {};
  };
  const page = {
    id: 'page-1',
    debuggerAttached: true,
    webContents: {
      isDestroyed: () => false,
      debugger: debuggerMock,
      executeJavaScript: async (script) => script.includes('getComputedStyle') ? { found: true, styles: { display: 'block' } } : { ok: true },
    },
  };
  const devtools = createInternalBrowserDevtools({ getPage: () => page, ensureDebugger: () => {}, storageDir: root });

  assert.deepEqual(await devtools.read({ kind: 'metrics', pageId: 'page-1' }), {
    pageId: 'page-1', metrics: [{ name: 'JSHeapUsedSize', value: 42 }],
  });
  assert.deepEqual(await devtools.read({ kind: 'computed-style', pageId: 'page-1', selector: '#app', properties: ['display'] }), {
    pageId: 'page-1', found: true, styles: { display: 'block' },
  });
  await devtools.evaluate({ pageId: 'page-1', functionDeclaration: '() => ({ ok: true })', arguments: [] }, 'owner-a');
  await devtools.emulate({ pageId: 'page-1', cpuRate: 4, colorScheme: 'dark' }, 'owner-a');
  assert.ok(sent.some((entry) => entry.method === 'Emulation.setCPUThrottlingRate' && entry.params.rate === 4));
  await devtools.emulate({ pageId: 'page-1', reset: true }, 'owner-a');
  assert.ok(sent.some((entry) => entry.method === 'Emulation.clearDeviceMetricsOverride'));

  const inputUpload = await devtools.uploadFile({ pageId: 'page-1', selector: 'input[type=file]', files: [upload], workspaceRoot: workspace }, 'owner-a');
  assert.equal(inputUpload.via, 'input');
  assert.deepEqual(sent.find((entry) => entry.method === 'DOM.setFileInputFiles'), {
    method: 'DOM.setFileInputFiles', params: { files: [fs.realpathSync(upload)], objectId: 'obj-input' },
  });
  await devtools.uploadFile({ pageId: 'page-1', selector: 'input[type=file]', files: ['fixture.txt'], workspaceRoot: workspace }, 'owner-a');
  assert.deepEqual(sent.filter((entry) => entry.method === 'DOM.setFileInputFiles').at(-1).params.files, [fs.realpathSync(upload)]);

  // A non-input control is clicked with the file chooser intercepted.
  let clicks = 0;
  const chooserUpload = await devtools.uploadFile(
    { pageId: 'page-1', files: [upload], workspaceRoot: workspace },
    'owner-a',
    {
      target: { selector: 'button', matchIndex: 0 },
      click: async () => {
        clicks += 1;
        assert.ok(sent.some((entry) => entry.method === 'Page.setInterceptFileChooserDialog' && entry.params.enabled === true));
        debuggerMock.emit('message', {}, 'Page.fileChooserOpened', { backendNodeId: 42, mode: 'selectSingle' });
      },
    },
  );
  assert.equal(chooserUpload.via, 'file-chooser');
  assert.equal(clicks, 1);
  assert.deepEqual(sent.filter((entry) => entry.method === 'DOM.setFileInputFiles').at(-1).params, { files: [fs.realpathSync(upload)], backendNodeId: 42 });
  assert.deepEqual(sent.filter((entry) => entry.method === 'Page.setInterceptFileChooserDialog').at(-1).params, { enabled: false });
  assert.equal(debuggerMock.listenerCount('message'), 0, 'chooser listener must be removed');

  // A coordinate target that opens a multi-file chooser.
  await devtools.uploadFile(
    { pageId: 'page-1', files: [upload, 'fixture.txt'], workspaceRoot: workspace },
    'owner-a',
    { target: null, click: async () => debuggerMock.emit('message', {}, 'Page.fileChooserOpened', { backendNodeId: 43, mode: 'selectMultiple' }) },
  );
  assert.equal(sent.filter((entry) => entry.method === 'DOM.setFileInputFiles').at(-1).params.backendNodeId, 43);

  await assert.rejects(
    devtools.uploadFile(
      { pageId: 'page-1', files: [upload, 'fixture.txt'], workspaceRoot: workspace },
      'owner-a',
      { target: null, click: async () => debuggerMock.emit('message', {}, 'Page.fileChooserOpened', { backendNodeId: 44, mode: 'selectSingle' }) },
    ),
    /single file/,
  );
  await assert.rejects(
    devtools.uploadFile({ pageId: 'page-1', selector: 'missing', files: [upload], workspaceRoot: workspace }, 'owner-a'),
    /not found/i,
  );
  fs.writeFileSync(path.join(workspace, '.env'), 'SECRET=1');
  fs.mkdirSync(path.join(workspace, '.ssh'));
  fs.writeFileSync(path.join(workspace, '.ssh', 'notes.txt'), 'x');
  for (const secret of ['.env', '.ssh/notes.txt', 'id_ed25519', 'deploy.pem']) {
    await assert.rejects(
      devtools.uploadFile({ pageId: 'page-1', selector: 'input[type=file]', files: [secret], workspaceRoot: workspace }, 'owner-a'),
      /Credential or key files/,
      `${secret} must be refused`,
    );
  }
  await assert.rejects(
    devtools.uploadFile({ pageId: 'page-1', selector: 'input[type=file]', files: ['/etc/hosts'], workspaceRoot: workspace }, 'owner-a'),
    /workspace/i,
  );
  await assert.rejects(
    devtools.uploadFile({ pageId: 'page-1', selector: 'input[type=file]', files: ['missing.png'], workspaceRoot: workspace }, 'owner-a'),
    /not found/i,
  );
  await assert.rejects(
    devtools.uploadFile({ pageId: 'page-1', selector: 'button', files: [upload], workspaceRoot: workspace }, 'owner-a'),
    /input type="file"/,
    'without a host click, a non-input target is refused',
  );
  const heap = await devtools.profile({ pageId: 'page-1', action: 'heap-snapshot' }, 'owner-a');
  assert.ok(typeof heap.artifactPath === 'string' && fs.existsSync(heap.artifactPath));
  assert.ok(heap.bytes > 0);
  const trace = await devtools.profile({ pageId: 'page-1', action: 'trace-start' }, 'owner-a');
  assert.equal(trace.started, true);
  const stoppedTrace = await devtools.profile({ pageId: 'page-1', action: 'trace-stop' }, 'owner-a');
  assert.equal(stoppedTrace.eventCount, 1);
  console.log('internal browser DevTools adapter verification passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
