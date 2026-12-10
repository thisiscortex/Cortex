const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { app, BrowserWindow, clipboard, ipcMain } = require('electron');
const scratch = process.env.CORTEX_FILE_VIEWER_SCRATCH;
const root = process.env.CORTEX_FILE_VIEWER_ROOT;
const fixtures = path.join(scratch, 'fixtures');
for (const name of ['userData', 'sessionData']) app.setPath(name, path.join(scratch, name));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let window, server, controller;
const result = { ok: false, checks: [], versions: { electron: process.versions.electron, chrome: process.versions.chrome }, screenshots: [] };
const consoleErrors = [];
const ev = (fn, value) => window.webContents.executeJavaScript(`(${fn.toString()})(${JSON.stringify(value) ?? ''})`);
async function until(fn, label, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await ev(fn)) return; await sleep(30); }
  throw new Error(`Timeout: ${label}`);
}
async function clickButton(label) {
  assert.equal(await ev(label => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label);
    if (!button) return false; button.click(); return true;
  }, label), true, `Missing button ${label}`);
}
async function clickAria(label) {
  assert.equal(await ev(label => {
    const button = document.querySelector(`button[aria-label="${CSS.escape(label)}"]`);
    if (!button) return false; button.click(); return true;
  }, label), true, `Missing button labelled ${label}`);
}
async function clickFileTarget(label) {
  const probe = await ev(label => {
    const matches = [...document.querySelectorAll('button, code')]
      .filter(node => node.textContent.includes(label));
    const button = matches.find(node => node instanceof HTMLButtonElement);
    if (button) button.click();
    return { clicked: !!button, matches: matches.map(node => ({ tag: node.tagName, className: node.className, text: node.textContent })) };
  }, label);
  assert.equal(probe.clicked, true, `Missing file target ${label}: ${JSON.stringify(probe.matches)}`);
}
async function open(name) {
  await ev(name => [...document.querySelectorAll('nav[aria-label="Fixture files"] button')].find(button => button.textContent === name).click(), name);
  await until(() => !!document.querySelector('[role="dialog"][aria-label="File viewer"]'), 'viewer dialog');
  await until(() => !document.querySelector('[role="dialog"] [role="status"]')?.textContent?.includes('Loading'), 'read finished');
}
async function screenshot(name) {
  await sleep(100);
  fs.writeFileSync(path.join(scratch, name), (await window.webContents.capturePage()).toPNG());
  result.screenshots.push(name);
}
app.whenReady().then(async () => {
  try {
    server = http.createServer((request, response) => {
      const requestUrl = new URL(request.url, 'http://localhost');
      const pathname = requestUrl.pathname;
      if (pathname === '/api/project-files') {
        assert.equal(requestUrl.searchParams.get('cwd'), fixtures);
        const query = requestUrl.searchParams.get('q') || '';
        const entries = [{ path: 'components/SessionsApp.tsx', kind: 'file' }]
          .filter(entry => entry.path.toLowerCase().includes(query.toLowerCase()));
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ entries, truncated: false, source: 'git', warning: null }));
        return;
      }
      const name = pathname === '/' ? 'index.html' : pathname.slice(1);
      const file = path.resolve(scratch, name);
      if (!file.startsWith(scratch + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.writeHead(404); response.end(); return; }
      response.setHeader('Content-Type', (file.endsWith('.js') || file.endsWith('.ts')) ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
      response.end(fs.readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}/`;
    window = new BrowserWindow({ show: process.env.CORTEX_FILE_VIEWER_VISIBLE !== '0', width: 1440, height: 1000,
      webPreferences: { sandbox: true, contextIsolation: true, plugins: true, backgroundThrottling: false,
        preload: path.join(scratch, 'preload.cjs'), additionalArguments: [`--proof-root=${fixtures}`] } });
    window.webContents.on('console-message', (_event, details, oldMessage) => {
      const message = typeof details === 'object' ? details.message : oldMessage;
      if (/Uncaught|Error:|unique.*key/i.test(message || '')) consoleErrors.push(message);
    });
    const revealed = [];
    const htmlPreviews = [];
    ipcMain.handle('proof:reveal', (_event, file) => { revealed.push(file); });
    ipcMain.handle('proof:clipboard-read', () => clipboard.readText());
    ipcMain.handle('proof:clipboard-write', (_event, text) => { clipboard.writeText(text); return true; });
    ipcMain.handle('proof:html-preview', (_event, file) => { htmlPreviews.push(file); return { opened: true }; });
    const { createFileViewerController } = require(path.join(root, 'electron/file-viewer-main'));
    controller = createFileViewerController({ ipcMain, BrowserWindow, getMainWindow: () => window, getAppUrl: () => origin,
      allowedRoots: [fixtures], shell: { openPath: async () => '', showItemInFolder: file => revealed.push(file) },
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [path.join(scratch, 'picked.txt')] }) } });
    await window.loadURL(origin);
    await until(() => !!document.querySelector('nav button'), 'mount');
    await open('sample.txt');
    await until(() => document.querySelector('[role="dialog"]')?.textContent.includes('français'), 'Unicode text');
    await ev(() => document.querySelector('[role="dialog"]')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    assert.ok(await ev(() => !!document.querySelector('[role="dialog"]')), 'Pointer down inside the panel keeps the viewer open');
    await ev(() => document.querySelector('[role="dialog"]')?.parentElement?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    await until(() => !document.querySelector('[role="dialog"]'), 'outside pointer down closes viewer');
    result.checks.push('Backdrop pointer down closes viewer; panel pointer down stays open');
    await open('sample.txt');
    await ev(() => { document.querySelector('[data-file-viewer-more]').click(); document.querySelector('[data-file-viewer-copy-path]').click(); });
    await until(async () => (await window.proof.clipboardText()).replaceAll('\\', '/').endsWith('/sample.txt'), 'native Copy path');
    await ev(() => document.querySelector('[data-file-viewer-more]').click());
    await until(() => document.querySelector('[data-file-viewer-copy-path]')?.textContent.includes('Path copied'), 'Copy path confirmation');
    await ev(() => document.querySelector('[data-file-viewer-more]').click());
    await ev(() => document.querySelector('[aria-label="Copy page"]').click());
    await until(async () => (await window.proof.clipboardText()).includes('français'), 'native Copy page');
    await until(() => document.querySelector('[aria-label="Copy page"]')?.getAttribute('title') === 'Copied', 'Copy page confirmation');
    result.checks.push('Native text reader and Unicode content');
    for (const name of ['sample.cpp', 'sample.tsx', 'sample.py', 'sample.go', 'sample.rs']) {
      await open(name);
      await until(() => !!document.querySelector('[role="dialog"] [class*="hljs-"]'), `syntax tokens ${name}`);
      result.checks.push(`Highlighted native file ${name}`);
    }
    await open('sample.cpp');
    await until(() => !!document.querySelector('[role="dialog"] [data-selected]'), 'line positioning');
    await until(() => !!document.querySelector('[role="dialog"] .hljs-keyword'), 'selected C++ worker tokens');
    for (const theme of ['dark', 'light']) {
      await ev(theme => document.documentElement.classList.toggle('theme-light', theme === 'light'), theme);
      const colors = await ev(() => {
        const keyword = document.querySelector('[role="dialog"] .hljs-keyword');
        const source = keyword?.closest('code');
        return keyword && { token: getComputedStyle(keyword).color, source: getComputedStyle(source).color };
      });
      assert.ok(colors && colors.token !== colors.source, `Visible ${theme} syntax colors`);
      await screenshot(`syntax-${theme}.png`);
    }
    result.checks.push('Visible syntax colors dark/light; line target');
    await ev(() => {
      const input = document.querySelector('[data-file-viewer-find]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Sample');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await until(() => document.querySelector('[role="dialog"]')?.textContent.includes('1 of 1'), 'file find');
    result.checks.push('Find in source page');
    await open('sample.md');
    await until(() => document.querySelector('[role="dialog"] h1')?.textContent === 'Rendered document', 'rendered Markdown');
    await until(() => !!document.querySelector('[role="dialog"] [class*="hljs-"]'), 'Markdown fence highlight');
    await clickButton('Source');
    await until(() => !!document.querySelector('[role="dialog"] [data-file-line]'), 'Markdown Source');
    await clickButton('Rendered');
    await ev(() => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === 'Open nested Markdown').click());
    await until(() => document.querySelector('[role="dialog"] h1')?.textContent === 'Nested document', 'nested Markdown link');
    await open('sample.md');
    await ev(() => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === 'docs/FEATURES.md').click());
    await until(() => document.querySelector('[role="dialog"] h1')?.textContent === 'Root documentation', 'project-root inline path');
    await clickFileTarget('SessionsApp.tsx');
    await until(() => document.querySelector('[role="dialog"]')?.textContent.includes('unique nested basename'), 'unique bare basename recovery');
    await until(() => !!document.querySelector('[role="dialog"] [data-selected]'), 'recovered basename line target');
    await ev(() => { document.querySelector('[data-file-viewer-more]').click(); document.querySelector('[data-file-viewer-reveal]').click(); });
    const recoveredPath = fs.realpathSync(path.join(fixtures, 'components', 'SessionsApp.tsx'));
    for (let i = 0; i < 100 && revealed.at(-1) !== recoveredPath; i++) await sleep(30);
    assert.equal(revealed.at(-1), recoveredPath, 'Recovered basename Reveal uses canonical nested path');
    result.checks.push('Markdown rendered/source, highlighted fences, document-relative/project-root paths and unique bare basename recovery');
    await clickFileTarget('HTML mockup');
    await until(() => !!document.querySelector('[role="dialog"] iframe[title="sample.html"]'), 'inline HTML UI');
    assert.equal(await ev(() => document.querySelector('[role="dialog"] iframe[title="sample.html"]')?.getAttribute('sandbox')), 'allow-scripts', 'Inline HTML did not use the opaque script-only sandbox');
    assert.equal(await ev(() => document.querySelectorAll('.chat-file-path[title^="Preview "][title$="sample.html"]').length), 1, 'HTML Markdown rendered more than one entry point');
    for (let i = 0; i < 100 && !window.webContents.mainFrame.framesInSubtree.some(frame => frame.url === 'about:srcdoc'); i++) await sleep(30);
    const htmlFrame = window.webContents.mainFrame.framesInSubtree.find(frame => frame.url === 'about:srcdoc');
    assert.ok(htmlFrame, 'HTML srcdoc frame did not load');
    assert.equal(await htmlFrame.executeJavaScript('document.querySelector("#html-preview-proof")?.dataset.ready'), 'ready', 'Inline HTML scripts did not execute with preview-local storage');
    const gestureZoom = await htmlFrame.executeJavaScript(`(() => {
      const event = new WheelEvent('wheel', { ctrlKey: true, deltaY: -400, clientX: 80, clientY: 60, cancelable: true });
      dispatchEvent(event);
      return new Promise(resolve => requestAnimationFrame(() => resolve({
        prevented: event.defaultPrevented,
        zoom: Number(document.documentElement.style.zoom || 1),
      })));
    })()`);
    assert.equal(gestureZoom.prevented, true, 'Inline HTML pinch/Ctrl+wheel gesture was not captured');
    assert.ok(gestureZoom.zoom > 1, 'Inline HTML gesture did not apply crisp CSS zoom on its first frame');
    assert.equal(await htmlFrame.executeJavaScript('document.documentElement.style.transform'), '', 'Inline HTML gesture used raster transform scaling');
    assert.equal(await htmlFrame.executeJavaScript("matchMedia('(max-width: 600px)').matches"), false, 'Inline HTML zoom changed the mockup breakpoint');
    assert.equal(await ev(() => !!document.querySelector('button[aria-label="Open HTML preview in a larger window"]')), true, 'Expanded HTML window action missing');
    await clickButton('Code');
    await until(() => !!document.querySelector('[role="dialog"] [data-file-line]'), 'HTML Code mode');
    await clickButton('UI');
    await until(() => !!document.querySelector('[role="dialog"] iframe[title="sample.html"]'), 'HTML UI mode restored');
    await screenshot('html-ui.png');
    result.checks.push('HTML has one chat target, opaque scripted UI/Code toggle, crisp direct gesture zoom with stable breakpoints and expanded-window action');
    await open('sample.html');
    await until(() => [...document.querySelectorAll('[role="dialog"] button')].some(button => button.textContent === 'UI')
      && [...document.querySelectorAll('[role="dialog"] button')].some(button => button.textContent === 'Code'), 'HTML UI/Code controls');
    assert.equal(await ev(() => [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent === 'Code')?.getAttribute('aria-pressed')), 'true', 'HTML opens source-first');
    await clickButton('UI');
    await until(() => !!document.querySelector('[role="dialog"] iframe[title="sample.html"]'), 'inline HTML UI');
    const htmlFrameDescriptor = await ev(() => {
      const frame = document.querySelector('[role="dialog"] iframe[title="sample.html"]');
      return frame && { sandbox: frame.getAttribute('sandbox'), source: frame.getAttribute('srcdoc') };
    });
    assert.equal(htmlFrameDescriptor.sandbox, 'allow-scripts', 'HTML UI uses an opaque script sandbox');
    assert.ok(htmlFrameDescriptor.source.includes('html-preview-proof') && htmlFrameDescriptor.source.includes('data-cortex-html-gesture-zoom'), 'HTML UI receives source and gesture zoom');
    let inlineFrame;
    for (let i = 0; i < 100; i++) {
      inlineFrame = window.webContents.mainFrame.framesInSubtree.find(frame => frame.url === 'about:srcdoc');
      if (inlineFrame) break;
      await sleep(30);
    }
    assert(inlineFrame, 'Inline HTML frame is attached');
    for (let i = 0; i < 100; i++) {
      if (await inlineFrame.executeJavaScript('document.querySelector("#html-preview-proof")?.dataset.ready') === 'ready') break;
      await sleep(30);
    }
    assert.equal(await inlineFrame.executeJavaScript('document.querySelector("#html-preview-proof")?.dataset.ready'), 'ready', 'Inline scripts run with preview-local storage');
    await clickAria('Open HTML preview in a larger window');
    const expectedHtmlPreview = fs.realpathSync(path.join(fixtures, 'sample.html'));
    for (let i = 0; i < 100 && htmlPreviews.at(-1) !== expectedHtmlPreview; i++) await sleep(30);
    assert.equal(htmlPreviews.at(-1), expectedHtmlPreview, 'Larger HTML preview uses the exact canonical file');
    await clickButton('Code');
    await until(() => !!document.querySelector('[role="dialog"] [data-file-line]'), 'HTML Code view');
    result.checks.push('HTML source-first UI/Code toggle, preview-local storage, opaque inline UI and larger preview action');
    await open('example.svg');
    await until(() => { const image = document.querySelector('[role="dialog"] img'); return image?.naturalWidth === 1600; }, 'decoded image');
    const fittedImage = await ev(() => { const rect = document.querySelector('[role="dialog"] img').getBoundingClientRect(); return { width: rect.width, height: rect.height }; });
    await clickAria('Zoom in');
    await until(() => document.querySelector('[role="dialog"] img')?.getAttribute('data-zoom') === '125', 'image zoom 125%');
    const zoomedImage = await ev(() => { const rect = document.querySelector('[role="dialog"] img').getBoundingClientRect(); return { width: rect.width, height: rect.height }; });
    assert.ok(Math.abs(zoomedImage.width / fittedImage.width - 1.25) < .02 && Math.abs(zoomedImage.height / fittedImage.height - 1.25) < .02, 'Image zoom uses fitted dimensions');
    await clickAria('Reset zoom');
    await until(() => document.querySelector('[role="dialog"] img')?.getAttribute('data-zoom') === '100', 'image zoom reset');
    const nativeGestureAnchor = await ev(() => {
      const image = document.querySelector('[role="dialog"] img');
      const rect = image.getBoundingClientRect();
      // Use an interior point that has room to remain anchored on both axes
      // when the first native gesture crosses from fitted to pannable layout.
      const imageX = 0.6;
      const imageY = 0.55;
      return {
        imageX,
        imageY,
        x: rect.left + rect.width * imageX,
        y: rect.top + rect.height * imageY,
      };
    });
    window.show();
    window.focus();
    window.webContents.focus();
    await ev(() => {
      window.__nativeWheelProof = null;
      document.addEventListener('wheel', event => {
        window.__nativeWheelProof = {
          ctrlKey: event.ctrlKey,
          deltaY: event.deltaY,
          target: event.target instanceof Element ? event.target.tagName : null,
        };
      }, { capture: true, once: true });
    });
    window.webContents.sendInputEvent({
      type: 'mouseMove',
      x: Math.round(nativeGestureAnchor.x),
      y: Math.round(nativeGestureAnchor.y),
    });
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Control' });
    window.webContents.sendInputEvent({
      type: 'mouseWheel',
      x: Math.round(nativeGestureAnchor.x),
      y: Math.round(nativeGestureAnchor.y),
      deltaX: 0,
      // Chromium's Windows host converts a positive native delta into the
      // negative DOM delta used by a pinch-out/Ctrl+wheel zoom gesture.
      deltaY: 240,
      wheelTicksY: 2,
      canScroll: true,
      hasPreciseScrollingDeltas: true,
      modifiers: ['ctrl'],
    });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Control' });
    await until(() => window.__nativeWheelProof !== null, 'native Ctrl+wheel dispatch');
    const nativeWheelProof = await ev(() => window.__nativeWheelProof);
    assert.equal(nativeWheelProof.ctrlKey, true, `Native wheel lost Ctrl modifier: ${JSON.stringify(nativeWheelProof)}`);
    assert.equal(nativeWheelProof.target, 'IMG', `Native wheel missed preview image: ${JSON.stringify(nativeWheelProof)}`);
    assert.ok(nativeWheelProof.deltaY < 0, `Native wheel did not produce a pinch-out DOM delta: ${JSON.stringify(nativeWheelProof)}`);
    await until(() => Number(document.querySelector('[role="dialog"] img')?.getAttribute('data-zoom')) > 100, 'native Ctrl+wheel image zoom');
    const anchoredPoint = await ev(({ imageX, imageY }) => {
      const rect = document.querySelector('[role="dialog"] img').getBoundingClientRect();
      return { x: rect.left + rect.width * imageX, y: rect.top + rect.height * imageY };
    }, nativeGestureAnchor);
    assert.ok(Math.abs(anchoredPoint.x - nativeGestureAnchor.x) <= 3, `Native gesture X anchor drifted by ${anchoredPoint.x - nativeGestureAnchor.x}px`);
    assert.ok(Math.abs(anchoredPoint.y - nativeGestureAnchor.y) <= 3, `Native gesture Y anchor drifted by ${anchoredPoint.y - nativeGestureAnchor.y}px`);
    await clickAria('Reset zoom');
    await until(() => document.querySelector('[role="dialog"] img')?.getAttribute('data-zoom') === '100', 'native gesture zoom reset');
    await screenshot('image.png');
    result.checks.push('Native image bytes decoded with fitted zoom controls and anchored Ctrl+wheel gesture');
    await ev(() => window.proof.failNextPdfZoomRead());
    await open('example.pdf');
    await until(() => !!document.querySelector('[role="dialog"] iframe[src^="blob:"]'), 'PDF iframe');
    await until(() => window.proof.failedPdfZoomReads() === 1, 'synthetic PDF zoom failure consumed');
    assert.ok(await ev(() => !!document.querySelector('[role="dialog"] iframe[src^="blob:"]')), 'PDF remains visible when initial zoom sync fails');
    assert.equal(await ev(() => document.querySelector('button[aria-label="Zoom in"]')?.disabled), true, 'PDF zoom stays disabled after failed initial sync');
    assert.equal(await ev(() => !!document.querySelector('[role="dialog"] [role="alert"]')?.textContent.includes('display')), false, 'Zoom sync failure is not a PDF render error');
    result.checks.push('PDF remains readable when initial native zoom sync is unavailable');
    await ev(() => document.querySelector('[role="dialog"] iframe').dispatchEvent(new Event('load')));
    for (let i = 0; i < 100; i++) {
      if (window.webContents.mainFrame.framesInSubtree.some(frame => frame.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'))) break;
      await sleep(50);
    }
    assert.ok(window.webContents.mainFrame.framesInSubtree.some(frame => frame.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/')), 'Built-in PDF viewer frame');
    const pdfFrame = window.webContents.mainFrame.framesInSubtree.find(frame => frame.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'));
    const nativePdfZoom = () => pdfFrame.executeJavaScript(`(() => {
      const deepFind = (root, selector) => {
        const own = root?.querySelector?.(selector); if (own) return own;
        for (const element of root?.querySelectorAll?.('*') || []) { const found = element.shadowRoot && deepFind(element.shadowRoot, selector); if (found) return found; }
        return null;
      };
      return Number.parseInt(deepFind(document, '#zoom-controls input')?.value || '', 10);
    })()`);
    await until(() => !document.querySelector('button[aria-label="Zoom in"]')?.disabled, 'PDF initial zoom sync');
    const initialPdfZoom = await nativePdfZoom();
    assert.equal(await ev(() => Number(document.querySelector('[role="dialog"] iframe')?.getAttribute('data-pdf-zoom'))), initialPdfZoom, 'Cortex reflects the native PDF zoom');
    if (initialPdfZoom !== 100) {
      await clickAria('Reset zoom');
      await until(() => document.querySelector('[role="dialog"] iframe')?.getAttribute('data-pdf-zoom') === '100', 'PDF initial reset state');
      for (let i = 0; i < 100 && await nativePdfZoom() !== 100; i++) await sleep(30);
      assert.equal(await nativePdfZoom(), 100, 'Native PDF initial reset');
    }
    await clickAria('Zoom in');
    await until(() => document.querySelector('[role="dialog"] iframe')?.getAttribute('data-pdf-zoom') === '125', 'PDF zoom state 125%');
    for (let i = 0; i < 100 && await nativePdfZoom() !== 125; i++) await sleep(30);
    assert.equal(await nativePdfZoom(), 125, 'Native PDF zoom applied');
    await screenshot('pdf-125.png');
    await clickAria('Reset zoom');
    await until(() => document.querySelector('[role="dialog"] iframe')?.getAttribute('data-pdf-zoom') === '100', 'PDF zoom reset state');
    for (let i = 0; i < 100 && await nativePdfZoom() !== 100; i++) await sleep(30);
    assert.equal(await nativePdfZoom(), 100, 'Native PDF zoom reset');
    await sleep(500); await screenshot('pdf.png');
    result.checks.push('Built-in readable PDF renderer with verified native zoom controls');
    await ev(() => document.querySelector('[role="dialog"] iframe').focus());
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until(() => !document.querySelector('[role="dialog"]'), 'Escape closes viewer from native PDF focus');
    await ev(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    result.checks.push('Native Escape while PDF iframe owns focus');
    await open('large.cpp');
    await until(() => !!document.querySelector('[role="dialog"] .hljs-comment'), 'large source first page');
    await clickButton('Next');
    await until(() => document.querySelector('[role="dialog"]')?.textContent.includes('int visible'), 'large source second page');
    await until(() => [...document.querySelectorAll('[role="dialog"] .hljs-comment')].some(node => node.textContent.includes('continues')), 'Cross-page comment continuity');
    result.checks.push('Bounded source paging and multiline comment context');
    await open('missing.txt');
    await until(() => !!document.querySelector('[role="dialog"] [role="alert"]'), 'missing-file error');
    await ev(() => { document.querySelector('[data-file-viewer-more]').click(); document.querySelector('[data-file-viewer-choose]').click(); });
    await until(() => document.querySelector('[role="dialog"]')?.textContent.includes('Explicit native picker grant'), 'picker selected file');
    result.checks.push('Missing file error and explicit native picker grant outside normal root');
    await ev(() => [...document.querySelectorAll('nav button')].find(button => button.textContent === 'slow.txt').click()); await sleep(30); await open('sample.cpp'); await sleep(400);
    assert.ok(await ev(() => !document.querySelector('[role="dialog"]')?.textContent.includes('OLD RESPONSE')), 'Old delayed read discarded');
    const navTarget = 'sample.txt';
    await ev(name => {
      const target = [...document.querySelectorAll('nav button')].find(button => button.textContent === name);
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
    }, navTarget);
    await until(() => !!document.querySelector('[role="menu"][aria-label="File actions"]'), 'file context menu');
    await screenshot('context-menu.png');
    await ev(() => [...document.querySelectorAll('[role="menu"] button')].find(button => button.textContent.includes('Copy path')).click());
    await until(async () => (await window.proof.clipboardText()).replaceAll('\\', '/').endsWith('/sample.txt'), 'context-menu Copy path');
    await ev(name => {
      const target = [...document.querySelectorAll('nav button')].find(button => button.textContent === name);
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 }));
    }, navTarget);
    await until(() => !!document.querySelector('[role="menu"][aria-label="File actions"]'), 'second file context menu');
    await ev(() => [...document.querySelectorAll('[role="menu"] button')].find(button => /Reveal|Explorer/.test(button.textContent)).click());
    assert.equal(revealed.at(-1), fs.realpathSync(path.join(fixtures, 'sample.txt')));
    await ev(name => {
      const target = [...document.querySelectorAll('nav button')].find(button => button.textContent === name);
      target.focus(); target.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    }, navTarget);
    await until(() => !!document.querySelector('[role="menu"]'), 'keyboard context menu');
    await ev(() => document.querySelector('[role="menu"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await until(() => !document.querySelector('[role="menu"]'), 'dismiss menu');
    assert.equal(revealed.filter(file => file === fs.realpathSync(path.join(fixtures, 'sample.txt'))).length, 1);
    assert.equal(await ev(() => document.querySelector('textarea[aria-label="Preserved chat draft"]').value), 'Draft must survive file preview.');
    window.setSize(620, 720); await sleep(100);
    await ev(() => document.documentElement.style.setProperty('--font-scale', '1.5'));
    await sleep(100);
    const narrow = await ev(() => {
      const bounds = document.querySelector('[role="dialog"]').getBoundingClientRect();
      return { left: bounds.left, right: bounds.right, viewport: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(narrow.left <= 1 && narrow.right >= narrow.viewport - 1 && !narrow.overflow, 'Narrow viewer should fill without page overflow');
    await screenshot('narrow-150.png');
    result.checks.push('Late response discarded; right-click and keyboard menu; one exact Reveal; draft preserved');
    assert.deepEqual(consoleErrors, []); result.ok = true;
  } catch (error) { result.error = error.stack; result.consoleErrors = consoleErrors; if (window && !window.isDestroyed()) await screenshot('failure.png'); }
  finally {
    fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify(result, null, 2));
    controller?.dispose(); if (window && !window.isDestroyed()) window.destroy(); server?.close();
    app.exit(result.ok ? 0 : 1);
  }
});
setTimeout(() => { result.error = 'Harness exceeded 120 seconds'; fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify(result)); app.exit(1); }, 120000).unref();
