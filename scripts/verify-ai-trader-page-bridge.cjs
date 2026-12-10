// Real Chromium regression: sibling fields must not rewrite the first shared
// label and starve the event loop through the page bridge's MutationObserver.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = process.env.CORTEX_ELECTRON_FIXTURE_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ai-labels-'));
app.setPath('userData', path.join(root, 'profile'));
let window;
const deadline = setTimeout(() => { console.error('AI Trader page bridge starved Chromium timers.'); app.exit(1); }, 10_000);
app.whenReady().then(async () => {
  fs.writeFileSync(path.join(root, 'index.html'), `<!doctype html><html><body>
    <div><label for="exchange">Exchange</label><select id="exchange" name="Select Exchange"><option>hyperliquid</option></select>
      <input id="account" aria-label="Api key"><label for="account">Api key<span>*</span></label>
      <input id="secret" aria-label="Secret key"><label for="secret">Secret key<span>*</span></label></div>
    <script>
      window.chrome={storage:{local:{get:async()=>({})}},runtime:{sendMessage:()=>{}}};
      window.mutations=0;new MutationObserver(()=>window.mutations++).observe(document.documentElement,{subtree:true,childList:true,characterData:true});
    </script><script src="bridge.js"></script></body></html>`);
  fs.copyFileSync(path.join(__dirname, '..', 'electron', 'ai-trader-page-bridge.js'), path.join(root, 'bridge.js'));
  window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  await window.loadFile(path.join(root, 'index.html'));
  const snapshot = await window.webContents.executeJavaScript(`new Promise(resolve=>setTimeout(()=>resolve({
    labels:Array.from(document.querySelectorAll('label')).map(label=>label.textContent),mutations:window.mutations
  }),250))`);
  assert.deepEqual(snapshot.labels, ['Exchange', 'Account / public address*', 'API wallet private key*']);
  assert.ok(snapshot.mutations < 10, 'Label updates must settle instead of repeatedly scheduling mutations.');
  console.log('PASS: AI Trader field labels remain associated and Chromium timers settle.');
  window.destroy();
  clearTimeout(deadline);
  app.exit(0);
}).catch(error => { console.error(error.message); app.exit(1); });
