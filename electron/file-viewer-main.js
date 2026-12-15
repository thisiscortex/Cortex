'use strict';

const fs = require('node:fs');
const appLocale = require('./app-locale');
const os = require('node:os');
const path = require('node:path');
const { isExactTrustedTopFrame } = require('./local-concierge-call-audio-assets');
const { parseChatPopupUrl } = require('./chat-popup-url');

const TEXT_BYTES = 200_000;
const MEDIA_BYTES = 64 * 1024 * 1024;
const PDF_VIEWER_ORIGIN = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai';
const PDF_ZOOM_MIN = 50;
const PDF_ZOOM_MAX = 300;
const LANGUAGES = {
  c: 'c', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hxx: 'cpp',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  py: 'python', go: 'go', rs: 'rust', java: 'java', sh: 'bash', bash: 'bash',
  zsh: 'bash', json: 'json', yaml: 'yaml', yml: 'yaml', html: 'xml', htm: 'xml',
  xml: 'xml', css: 'css', sql: 'sql', md: 'markdown', markdown: 'markdown',
};
const MEDIA = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'],
  webp: ['image', 'image/webp'], gif: ['image', 'image/gif'], svg: ['image', 'image/svg+xml'],
  bmp: ['image', 'image/bmp'], heic: ['image', 'image/heic'], pdf: ['pdf', 'application/pdf'],
  mp4: ['video', 'video/mp4'], webm: ['video', 'video/webm'], mov: ['video', 'video/quicktime'],
  m4v: ['video', 'video/x-m4v'], mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'],
  ogg: ['audio', 'audio/ogg'], m4a: ['audio', 'audio/mp4'], flac: ['audio', 'audio/flac'],
};
function fail(message) { throw new Error(message); }
function within(file, root) {
  const relative = path.relative(root, file);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
function identity(stat) { return `${stat.dev}:${stat.ino}`; }
function filePath(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096 || /[\0\r\n]/.test(raw)) fail('Invalid file path.');
  const expanded = raw.startsWith('~/') || raw.startsWith('~\\') ? path.join(os.homedir(), raw.slice(2)) : raw;
  if (!path.isAbsolute(expanded)) fail('File viewer requires an absolute path.');
  return path.resolve(expanded);
}

function defaultAllowedRoots() {
  const candidates = [os.homedir(), os.tmpdir()];
  // macOS exposes process temp under /var/folders, while tool-shared files
  // commonly live under /tmp (canonical /private/tmp). Both remain subject to
  // the same canonical path, descriptor and mutation checks below.
  if (process.platform !== 'win32') candidates.push('/tmp');
  return [...new Set(candidates.map(root => fs.realpathSync(root)))];
}

/** Native-only bounded reads. No HTTP filesystem oracle or app-surface bridge. */
function createFileViewerController({ ipcMain, dialog, shell, BrowserWindow, getMainWindow, getAppUrl,
  isChatPopupSender = () => false, allowedRoots = defaultAllowedRoots() }) {
  const roots = [...new Set(allowedRoots.map(root => fs.realpathSync(root)))];
  const grants = new Map();
  const watched = new Map();
  const picking = new Set();
  function assertSender(event) {
    if (!event?.senderFrame || event.senderFrame !== event.sender?.mainFrame) fail('File viewer requires a trusted top frame.');
    if (isExactTrustedTopFrame(event, getMainWindow(), getAppUrl())) return;
    if (isChatPopupSender(event)) {
      try {
        const actual = new URL(event.senderFrame.url);
        const expected = new URL(getAppUrl());
        if (actual.origin === expected.origin && actual.pathname === expected.pathname && parseChatPopupUrl(actual.href)) return;
      } catch { /* Reject unparseable or foreign page URLs. */ }
    }
    fail('File viewer is only available in the Cortex workspace or chat window.');
  }
  function watchSender(sender) {
    if (watched.has(sender)) return;
    const navigation = (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) grants.delete(sender.id);
    };
    const escape = (_event, input) => {
      if (input.type !== 'keyDown' || input.key !== 'Escape') return;
      try {
        // PDF keyboard events stay inside their frame; validate its owning
        // Cortex document again before notifying only this renderer.
        assertSender({ sender, senderFrame: sender.mainFrame });
        sender.send('file-viewer:escape');
      } catch { /* A navigated or destroyed window receives no notification. */ }
    };
    const cleanup = () => {
      grants.delete(sender.id);
      sender.removeListener?.('before-input-event', escape);
      sender.removeListener?.('did-start-navigation', navigation);
      sender.removeListener?.('destroyed', cleanup);
      watched.delete(sender);
    };
    watched.set(sender, cleanup);
    sender.on?.('before-input-event', escape);
    sender.on?.('did-start-navigation', navigation);
    sender.once?.('destroyed', cleanup);
  }
  function senderGrants(event) {
    watchSender(event.sender);
    if (!grants.has(event.sender.id)) grants.set(event.sender.id, new Map());
    return grants.get(event.sender.id);
  }
  function openVerified(event, raw, pickingFile = false, projectRoot = null) {
    const input = filePath(raw);
    let canonical;
    try { canonical = fs.realpathSync(input); }
    catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') fail('This file does not exist.');
      throw error;
    }
    const permitted = roots.some(root => within(canonical, root))
      || (projectRoot !== null && within(canonical, projectRoot));
    const granted = grants.get(event.sender.id)?.get(canonical);
    if (!pickingFile && !permitted && !granted) fail('Choose this file with Open file to grant access outside home or temporary folders.');
    const fd = fs.openSync(canonical, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) fail('File viewer accepts regular files only.');
      // Re-resolve after opening, and bind the authorized path to the opened descriptor.
      if (fs.realpathSync(input) !== canonical || identity(fs.statSync(canonical)) !== identity(stat)) fail('The file changed while opening. Try again.');
      if (!pickingFile && !permitted && granted !== identity(stat)) fail('The selected file was replaced. Choose it again with Open file.');
      return { fd, stat, canonical };
    } catch (error) { fs.closeSync(fd); throw error; }
  }
  function read(event, input) {
    assertSender(event);
    watchSender(event.sender);
    if (!input || typeof input !== 'object') fail('A file path is required.');
    const offset = input.offset ?? 0;
    const maxBytes = input.maxBytes ?? TEXT_BYTES;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 4 || maxBytes > TEXT_BYTES) fail('Invalid file page bounds.');
    let projectRoot = null;
    if (input.projectRoot !== undefined) {
      const rootInput = filePath(input.projectRoot);
      try { projectRoot = fs.realpathSync(rootInput); }
      catch { fail('The project directory is unavailable.'); }
      let rootStat;
      try { rootStat = fs.statSync(projectRoot); }
      catch { fail('The project directory is unavailable.'); }
      if (!rootStat.isDirectory()) fail('The project directory is unavailable.');
    }
    const { fd, stat, canonical } = openVerified(event, input.path, false, projectRoot);
    try {
      if (projectRoot !== null && !within(canonical, projectRoot)) fail('Resolved file is outside the project directory.');
      if (offset > stat.size) fail('The file changed. Reload it before reading another page.');
      const extension = path.extname(canonical).slice(1).toLowerCase();
      const language = LANGUAGES[extension];
      const result = { path: canonical, name: path.basename(canonical), size: stat.size, mtimeMs: stat.mtimeMs,
        kind: extension === 'md' || extension === 'markdown' ? 'markdown' : 'text', language,
        offset, nextOffset: null, truncated: false };
      if (MEDIA[extension]) {
        const [kind, mime] = MEDIA[extension];
        if (offset !== 0) fail('Media preview does not accept a text page offset.');
        if (stat.size > MEDIA_BYTES) fail('This media file exceeds the 64 MiB preview limit. Use Open with default app.');
        const bytes = Buffer.alloc(stat.size);
        let total = 0;
        while (total < bytes.length) { const count = fs.readSync(fd, bytes, total, bytes.length - total, total); if (!count) break; total += count; }
        if (total !== stat.size) fail('The file changed while reading. Reload it.');
        if (kind === 'pdf' && bytes.subarray(0, 1024).indexOf('%PDF-') < 0) fail('This file does not contain a valid PDF header.');
        return { ...result, kind, mime, base64: bytes.toString('base64') };
      }
      const header = Buffer.alloc(3);
      fs.readSync(fd, header, 0, header.length, 0);
      const utf16 = header[0] === 0xff && header[1] === 0xfe ? 'utf-16le'
        : header[0] === 0xfe && header[1] === 0xff ? 'utf-16be' : null;
      const bom = utf16 ? 2 : header.equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0;
      const start = offset === 0 ? bom : offset;
      if (utf16 && (start - bom) % 2) fail('Invalid text page offset.');
      const length = Math.min(maxBytes - (utf16 ? maxBytes % 2 : 0), Math.max(0, stat.size - start));
      const bytes = Buffer.alloc(length);
      const count = fs.readSync(fd, bytes, 0, length, start);
      let text;
      try {
        text = new TextDecoder(utf16 || 'utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, count), { stream: start + count < stat.size });
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return { ...result, kind: 'unsupported' };
      } catch { return { ...result, kind: 'unsupported' }; }
      let newlines = 0;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n' && ++newlines === 1999) { text = text.slice(0, i + 1); break; }
      }
      if (start + count < stat.size && text.includes('\n')) text = text.slice(0, text.lastIndexOf('\n') + 1);
      const consumed = utf16 ? text.length * 2 : Buffer.byteLength(text, 'utf8');
      const next = start + consumed;
      if (next < stat.size && consumed === 0) fail('Text page is too small for the next character.');
      return { ...result, text, encoding: utf16 || 'utf-8', lineCount: (text.match(/\n/g) || []).length,
        nextOffset: next < stat.size ? next : null, truncated: next < stat.size };
    } finally {
      try {
        const after = fs.fstatSync(fd);
        if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs) fail('The file changed while reading. Reload it.');
      } finally { fs.closeSync(fd); }
    }
  }
  async function pick(event) {
    assertSender(event);
    if (picking.has(event.sender.id)) return null;
    picking.add(event.sender.id);
    const originalGrants = senderGrants(event);
    try {
      const owner = BrowserWindow?.fromWebContents?.(event.sender) || getMainWindow();
      const selected = await dialog.showOpenDialog(owner, { title: appLocale.t('viewerOpenFile'), properties: ['openFile'] });
      assertSender(event); // A dialog may outlive its original trusted document.
      if (grants.get(event.sender.id) !== originalGrants) fail('The window navigated while choosing a file. Open the picker again.');
      if (selected.canceled || !selected.filePaths?.[0]) return null;
      const file = openVerified(event, selected.filePaths[0], true);
      try {
        const entries = senderGrants(event);
        entries.set(file.canonical, identity(file.stat));
        while (entries.size > 64) entries.delete(entries.keys().next().value);
        return { path: file.canonical };
      } finally { fs.closeSync(file.fd); }
    } finally { picking.delete(event.sender.id); }
  }
  async function openExternal(event, raw) {
    assertSender(event);
    const file = openVerified(event, raw);
    fs.closeSync(file.fd);
    const error = await shell.openPath(file.canonical);
    if (error) fail('The default application could not open this file.');
    return { opened: true };
  }
  function reveal(event, raw) {
    assertSender(event);
    const canonical = fs.realpathSync(filePath(raw));
    const stat = fs.statSync(canonical);
    if (!stat.isFile() && !stat.isDirectory()) fail('Reveal requires an existing file or folder.');
    // Revealing metadata does not confer content-read or external-open authority.
    shell.showItemInFolder(canonical);
    return { revealed: true, path: canonical };
  }
  async function exactPdfViewerFrame(sender) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const descendants = sender.mainFrame?.framesInSubtree;
      const frames = Array.isArray(descendants)
        ? descendants.filter(frame => frame.url.startsWith(`${PDF_VIEWER_ORIGIN}/`))
        : [];
      if (frames.length > 1) fail('The PDF preview is not ready.');
      if (frames.length === 1) {
        const ready = await frames[0].executeJavaScript(`(() => {
          const deepFind = (root, selector) => {
            const own = root?.querySelector?.(selector); if (own) return own;
            for (const element of root?.querySelectorAll?.('*') || []) {
              const found = element.shadowRoot && deepFind(element.shadowRoot, selector);
              if (found) return found;
            }
            return null;
          };
          const zoom = Number.parseInt(deepFind(document, '#zoom-controls input')?.value || '', 10);
          return Number.isInteger(zoom) && zoom >= ${PDF_ZOOM_MIN} && zoom <= ${PDF_ZOOM_MAX};
        })()`).catch(() => false);
        if (ready) return frames[0];
      }
      if (sender.isDestroyed?.()) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    fail('The PDF preview is not ready.');
  }
  async function setPdfZoom(event, input) {
    assertSender(event);
    if (!input || typeof input !== 'object' || Object.keys(input).join(',') !== 'zoom'
      || !Number.isInteger(input.zoom) || input.zoom < PDF_ZOOM_MIN || input.zoom > PDF_ZOOM_MAX) {
      fail('Invalid PDF zoom.');
    }
    const frame = await exactPdfViewerFrame(event.sender);
    const requested = input.zoom;
    const observed = await frame.executeJavaScript(`(async () => {
      const deepFind = (root, selector) => {
        const own = root?.querySelector?.(selector); if (own) return own;
        for (const element of root?.querySelectorAll?.('*') || []) {
          const found = element.shadowRoot && deepFind(element.shadowRoot, selector);
          if (found) return found;
        }
        return null;
      };
      const input = deepFind(document, '#zoom-controls input');
      if (!input) return null;
      for (let step = 0; step < 32; step += 1) {
        const current = Number.parseInt(input.value, 10);
        if (current === ${requested}) return current;
        const controls = deepFind(document, '#zoom-controls');
        const buttons = [...(controls?.querySelectorAll('cr-icon-button') || [])];
        const button = current < ${requested} ? buttons.at(-1) : buttons[0];
        if (!button || button.disabled) return current;
        button.click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      return Number.parseInt(input.value, 10);
    })()`);
    if (observed !== requested) fail('The PDF preview could not apply that zoom.');
    return { zoom: observed };
  }
  async function getPdfZoom(event) {
    assertSender(event);
    const frame = await exactPdfViewerFrame(event.sender);
    // Chromium exposes the toolbar before its initial auto-fit settles. Sample
    // only after that short native transition so Cortex never reports the
    // transient 100% value while the page is visibly at (for example) 75%.
    await new Promise(resolve => setTimeout(resolve, 500));
    assertSender(event);
    const zoom = await frame.executeJavaScript(`(() => {
      const deepFind = (root, selector) => {
        const own = root?.querySelector?.(selector); if (own) return own;
        for (const element of root?.querySelectorAll?.('*') || []) {
          const found = element.shadowRoot && deepFind(element.shadowRoot, selector);
          if (found) return found;
        }
        return null;
      };
      return Number.parseInt(deepFind(document, '#zoom-controls input')?.value || '', 10);
    })()`);
    if (!Number.isInteger(zoom) || zoom < PDF_ZOOM_MIN || zoom > PDF_ZOOM_MAX) fail('The PDF preview is not ready.');
    return { zoom };
  }
  ipcMain.handle('file-viewer:read', read);
  ipcMain.handle('file-viewer:pick', pick);
  ipcMain.handle('file-viewer:open-external', openExternal);
  ipcMain.handle('file-viewer:reveal', reveal);
  ipcMain.handle('file-viewer:pdf-zoom-read', getPdfZoom);
  ipcMain.handle('file-viewer:pdf-zoom', setPdfZoom);
  return { dispose() {
    for (const channel of ['file-viewer:read', 'file-viewer:pick', 'file-viewer:open-external', 'file-viewer:reveal', 'file-viewer:pdf-zoom-read', 'file-viewer:pdf-zoom']) ipcMain.removeHandler(channel);
    for (const cleanup of [...watched.values()]) cleanup();
    grants.clear(); picking.clear();
  } };
}
module.exports = { createFileViewerController, defaultAllowedRoots, TEXT_BYTES, MEDIA_BYTES };
