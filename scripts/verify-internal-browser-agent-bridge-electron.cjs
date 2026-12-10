// Real-Electron check for the browser → session bridge: a real page, real
// isolated worlds, real capturePage and real fetch to a scripted NDJSON
// session server. No provider turn is spent.
//
//   node_modules/.bin/electron scripts/verify-internal-browser-agent-bridge-electron.cjs

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { createInternalBrowserInjection, executeInEntryWorld } = require('../electron/internal-browser-injection');
const { createInternalBrowserAgentBridge } = require('../electron/internal-browser-agent-bridge');

const PAGE_HTML = `<!doctype html><title>Trade</title>
<body style="margin:0;background:#fff">
<div id="chart" style="position:absolute;left:20px;top:30px;width:300px;height:200px;background:#0a0"></div>
<button id="buy">buy</button><output id="status">idle</output>
<script>window.pageSecret = 'main-world';</script></body>`;

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  const turns = [];
  const pageServer = await listen((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(PAGE_HTML); });
  const sessionServer = await listen((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (req.url.includes('/approval') || req.url.includes('/interrupt')) { res.end('{}'); return; }
      const body = JSON.parse(raw);
      turns.push({ url: req.url, body });
      res.setHeader('Content-Type', 'application/x-ndjson');
      res.write(`${JSON.stringify({ type: 'turn', turnId: `t${turns.length}` })}\n`);
      setTimeout(() => {
        res.end(`${JSON.stringify({ type: 'done', reply: '{"action":"buy","sizeUsd":50,"confidence":0.9,"reason":"test"}' })}\n`);
      }, 50);
    });
  });
  const pageUrl = `http://127.0.0.1:${pageServer.address().port}/trade`;
  const appUrl = `http://127.0.0.1:${sessionServer.address().port}`;
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-bridge-electron-'));

  const win = new BrowserWindow({ show: true, width: 800, height: 600, webPreferences: { contextIsolation: true, sandbox: true } });
  await win.loadURL(pageUrl);
  const page = { id: String(win.webContents.id), background: false, debuggerAttached: false, webContents: win.webContents };
  const pages = [page];
  const logs = [];
  const bridge = createInternalBrowserAgentBridge({
    getAppUrl: () => appUrl,
    getPages: () => pages,
    executeInEntryWorld,
    log: (event, fields) => logs.push({ event, ...fields }),
  });
  const injection = createInternalBrowserInjection({ getPage: () => page, getPages: () => pages, agentBridge: bridge });
  injection.wirePage(page);

  // The agent script: click "buy" when the validated decision says so.
  const source = `
    const r = await cortex.ask({ key: 'tick', vars: { title: document.title, seesPageSecret: typeof window.pageSecret }, capture: { selector: '#chart' } });
    document.getElementById('status').textContent = JSON.stringify(r);
    if (r.ok && r.data.action === 'buy') document.getElementById('buy').dataset.clicked = String(r.data.sizeUsd);
  `;
  const registered = await injection.register({
    source,
    urlPattern: `http://127.0.0.1:${pageServer.address().port}/*`,
    bridge: {
      promptTemplate: 'Buy, sell or hold?',
      allowCapture: true,
      responseSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['buy', 'sell', 'hold'] },
          sizeUsd: { type: 'number', maximum: 100 },
          confidence: { type: 'number' },
          reason: { type: 'string' },
        },
      },
    },
    __cortexBridgeTarget: { provider: 'claude', slug: 'proj', sessionId: 'sess-1', uploadsDir },
  }, 'owner', 'script');
  assert.ok(registered.bridge, 'registration reports bridge status');

  const deadline = Date.now() + 15_000;
  let status = 'idle';
  while (Date.now() < deadline) {
    status = await win.webContents.executeJavaScript(`document.getElementById('status').textContent`);
    if (status !== 'idle') break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const result = JSON.parse(status);
  assert.equal(result.ok, true, status);
  assert.equal(result.data.action, 'buy');
  assert.equal(await win.webContents.executeJavaScript(`document.getElementById('buy').dataset.clicked`), '50', 'the page acted on the decision');

  assert.equal(turns.length, 1);
  assert.equal(turns[0].url, '/api/session/proj/sess-1?provider=claude');
  assert.match(turns[0].body.message, /"seesPageSecret":"undefined"/, 'the bridge world is isolated from page globals');
  assert.equal(turns[0].body.attachments.length, 1);
  const png = fs.readFileSync(turns[0].body.attachments[0]);
  assert.equal(png.subarray(1, 4).toString(), 'PNG', 'a real screenshot was captured');
  assert.equal(await win.webContents.executeJavaScript('typeof globalThis.__cortexBridge'), 'undefined', 'the page cannot reach the queue');

  await injection.remove({ all: true }, 'owner');
  assert.equal(fs.readdirSync(uploadsDir).length, 0);
  assert.deepEqual(logs.map((line) => line.event), ['enqueued', 'captured', 'dispatched', 'done', 'detached']);

  bridge.dispose();
  pageServer.close();
  sessionServer.close();
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  console.log('verify-internal-browser-agent-bridge-electron: ok');
}

app.whenReady().then(main).then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
