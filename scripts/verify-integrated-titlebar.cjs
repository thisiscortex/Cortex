'use strict';

// Isolated native smoke: production window options, preload, appearance script
// and stylesheet, with representative toolbar markup (no provider/state access).
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildMainWindowOptions } = require('../electron/main-window-options');
const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-titlebar-'));
app.setPath('userData', path.join(temporary, 'userData'));
app.setPath('sessionData', path.join(temporary, 'sessionData'));
const output = process.env.CORTEX_TITLEBAR_SCREENSHOT;

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    ...buildMainWindowOptions({ preloadPath: path.join(root, 'electron/preload.js'), productId: 'cortex' }),
    show: false,
  });
  try {
    if (process.env.CORTEX_TITLEBAR_ORIGIN) {
      // Unlike the static fixture, exercise Next/React root hydration too.
      const origin = new URL(process.env.CORTEX_TITLEBAR_ORIGIN);
      assert.ok(['127.0.0.1', 'localhost'].includes(origin.hostname), 'Use a local development server');
      const waitFor = async expression => {
        for (let i = 0; i < 200; i++) {
          if (await window.webContents.executeJavaScript(expression)) return;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error(`Timed out: ${expression}`);
      };
      await window.loadURL(origin.href);
      await waitFor("!!document.querySelector('#sidebar-brand')");
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await window.webContents.executeJavaScript("document.documentElement.dataset.cortexTitlebar"), 'integrated-macos');
      for (const width of [1280, 900]) {
        window.setSize(width, 650);
        for (const theme of ['dark', 'light']) {
          for (const scale of [1, 1.08, 1.3]) {
            const result = await window.webContents.executeJavaScript(`(() => {
              document.documentElement.classList.toggle('theme-light', ${theme === 'light'});
              document.documentElement.style.setProperty('--font-scale', '${scale}');
              const brand = document.querySelector('#sidebar-brand');
              const controls = [...brand.querySelectorAll('button')].filter(button => button.getBoundingClientRect().width);
              return { logo:getComputedStyle(brand.querySelector('h1')).display,
                safe:controls.every(button => button.getBoundingClientRect().left >= 84),
                fits:controls.every(button => button.getBoundingClientRect().right <= brand.getBoundingClientRect().right) };
            })()`);
            assert.equal(result.logo, 'none');
            assert.equal(result.safe, true, `native control overlap at ${width}/${scale}/${theme}`);
            assert.equal(result.fits, true, `sidebar overflow at ${width}/${scale}/${theme}`);
          }
        }
      }
      await window.webContents.executeJavaScript("document.documentElement.classList.remove('theme-light'); document.documentElement.style.setProperty('--font-scale','1')");
      window.setSize(1280, 650);
      if (output) fs.writeFileSync(output, (await window.capturePage()).toPNG());
      await window.webContents.executeJavaScript("document.querySelectorAll('#sidebar-brand > button')[1].click()");
      await waitFor("!document.querySelector('#sidebar')");
      assert.ok(await window.webContents.executeJavaScript("document.querySelector('#chat-header').getBoundingClientRect().left + parseFloat(getComputedStyle(document.querySelector('#chat-header')).paddingLeft) >= 84"));
      await window.loadURL(origin.href);
      await waitFor("!!document.querySelector('#chat-header')");
      assert.equal(await window.webContents.executeJavaScript("document.documentElement.dataset.cortexTitlebar"), 'integrated-macos');
      console.log('PASS: hydrated Next workspace, 12 overlap states, sidebar toggle and reload marker.');
      return;
    }
    const css = fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8').replace(/^@import[^;]+;/gm, '');
    const layout = fs.readFileSync(path.join(root, 'app/layout.tsx'), 'utf8');
    // The theme snippet is an interpolated import and this fixture does not cover theme.
    const appearance = layout.match(/const appearanceInitScript = `([^`]+)`;/)[1].replace('${themeInitSnippet}', '');
    const html = `<!doctype html><html><head><style>${css}</style><script>${appearance}</script></head>
      <body><div id="sidebar" style="--sidebar-width:220px"><div id="sidebar-brand"><img class="brand-icon"><h1>Cortex</h1>
      <button class="brand-about-btn" aria-label="Search">⌕</button>
      <button class="brand-about-btn" aria-label="Hide sidebar">◧</button>
      <div class="brand-more"><button class="brand-about-btn" aria-label="More">☰</button></div></div>
      <div class="provider-selector">Claude · Codex</div></div>
      <div id="main" data-chat-surface="workspace"><div id="chat-header">
      <span class="source-badge local">CLI</span><div id="chat-header-text"><div id="chat-title">Select a Codex session</div></div>
      <div id="chat-header-actions"><div data-header-tools><button class="browser-quick-btn" aria-label="Session tools" aria-expanded="false">▦ Tools</button>
      <div role="dialog" aria-label="Session tools" hidden></div></div></div></div></div>
      <script>document.addEventListener('click',()=>{window.clickCount=(window.clickCount||0)+1})</script></body></html>`;
    const fixture = path.join(temporary, 'fixture.html');
    fs.writeFileSync(fixture, html);
    await window.loadFile(fixture);
    const integrated = process.platform === 'darwin';
    if (integrated) assert.deepEqual(window.getWindowButtonPosition(), { x: 14, y: 19 });
    assert.equal(await window.webContents.executeJavaScript('window.claudeSessions.windowChrome'), integrated ? 'integrated-macos' : 'native');
    let states = 0;
    for (const width of [1280, 760]) {
      window.setSize(width, 650);
      for (const theme of ['dark', 'light']) {
        for (const scale of [1, 1.08, 1.3]) {
          await window.webContents.executeJavaScript(`document.documentElement.classList.toggle('theme-light', ${theme === 'light'}); document.documentElement.style.setProperty('--font-scale', '${scale}');`);
          const geometry = await window.webContents.executeJavaScript(`(() => {
            const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return {x:r.x,y:r.y,right:r.right,bottom:r.bottom}; };
            return { brand:box('#sidebar-brand'), header:box('#chat-header'), button:box('#sidebar-brand button'),
              drag:getComputedStyle(document.querySelector('#chat-header')).webkitAppRegion,
              control:getComputedStyle(document.querySelector('#chat-header-actions')).webkitAppRegion,
              headerTriggerCount:document.querySelectorAll('#chat-header-actions button[aria-label="Session tools"]').length,
              overflow:document.body.scrollWidth > document.body.clientWidth + 1 };
          })()`);
          assert.equal(geometry.brand.y, 0);
          assert.equal(geometry.header.y, 0);
          assert.equal(geometry.headerTriggerCount, 1);
          assert.equal(geometry.overflow, false, JSON.stringify({width,theme,scale,geometry}));
          if (integrated) {
            assert.ok(geometry.button.x >= 84, `traffic-light safe inset at ${scale}`);
            assert.equal(geometry.drag, 'drag');
            assert.equal(geometry.control, 'no-drag');
          }
          await window.webContents.executeJavaScript('window.clickCount = 0');
          const button = geometry.button;
          window.webContents.sendInputEvent({ type: 'mouseDown', x: Math.ceil(button.x + 5), y: Math.ceil(button.y + 5), button: 'left', clickCount: 1 });
          window.webContents.sendInputEvent({ type: 'mouseUp', x: Math.ceil(button.x + 5), y: Math.ceil(button.y + 5), button: 'left', clickCount: 1 });
          await new Promise(resolve => setTimeout(resolve, 30));
          assert.ok(await window.webContents.executeJavaScript('window.clickCount > 0'), 'native input reaches toolbar controls');
          states++;
        }
      }
    }
    if (integrated) {
      await window.webContents.executeJavaScript("document.querySelector('#sidebar').remove()");
      assert.ok(await window.webContents.executeJavaScript("document.querySelector('#chat-header .source-badge').getBoundingClientRect().x >= 84"));
      await window.webContents.executeJavaScript("document.querySelector('#main').remove()");
      assert.ok(await window.webContents.executeJavaScript("parseFloat(getComputedStyle(document.body).paddingTop) > 0"));
    }
    if (output) {
      await window.loadFile(fixture);
      window.setSize(1280, 650);
      window.show();
      await new Promise(resolve => setTimeout(resolve, 150));
      fs.writeFileSync(output, (await window.capturePage()).toPNG());
    }
    console.log(`PASS: ${states} native toolbar states, preload marker, drag exclusions, native clicks, hidden sidebar and route inset.`);
  } finally {
    window.destroy();
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
