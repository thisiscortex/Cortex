const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = process.env.CORTEX_ELECTRON_FIXTURE_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ai-platform-'));
app.setPath('userData', path.join(root, 'profile'));
const deadline = setTimeout(() => { console.error('AI Trader platform fixture timed out.'); app.exit(1); }, 15_000);
let window;
// Keep the process alive between comparison fixtures; quit explicitly at the end.
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  fs.writeFileSync(path.join(root, 'baseline.js'), execFileSync('git', ['show', '0376345e2fc90c58e18573ec7c21e0c5c01950a8:electron/ai-trader-page-bridge.js'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }));
  fs.copyFileSync(path.join(__dirname, '..', 'electron', 'ai-trader-page-bridge.js'), path.join(root, 'current.js'));
  const check = async (name, platform, associated) => {
    const input = (id, label) => `<div><div><label ${associated ? `for="${id}"` : ''}>${label}<span>*</span></label><input id="${id}" aria-label="${label}"></div></div>`;
    fs.writeFileSync(path.join(root, `${name}.html`), `<!doctype html><html><body>
      <label for="exchange">Exchange</label><select id="exchange" name="Select Exchange"><option>hyperliquid</option></select>
      ${input('account', 'Api key')}${input('secret', 'Secret key')}
      <script>Object.defineProperty(navigator,'platform',{value:${JSON.stringify(platform)}});
      window.chrome={storage:{local:{get:async()=>({})}},runtime:{sendMessage:()=>{}}};</script>
      <script src="${name === 'baseline-mac' ? 'baseline' : 'current'}.js"></script></body></html>`);
    window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    await window.loadFile(path.join(root, `${name}.html`));
    const result = await window.webContents.executeJavaScript(`new Promise(resolve=>setTimeout(()=>resolve({
      labels:Array.from(document.querySelectorAll('label')).map(label=>label.textContent),
      placeholders:Array.from(document.querySelectorAll('input')).map(input=>input.placeholder)
    }),200))`);
    window.destroy();
    return result;
  };
  const baseline = await check('baseline-mac', 'MacIntel', false);
  const current = await check('current-mac', 'MacIntel', false);
  assert.deepEqual(current, baseline, 'macOS legacy label handling must match HEAD, including unassociated labels');
  const windows = await check('current-win', 'Win32', true);
  assert.deepEqual(windows.labels, ['Exchange', 'Account / public address*', 'API wallet private key*']);
  console.log('PASS: Chromium macOS label behavior matches HEAD; Windows associated labels remain fixed.');
  clearTimeout(deadline);
  app.exit(0);
}).catch(error => { console.error(error); if (window && !window.isDestroyed()) window.destroy(); app.exit(1); });
