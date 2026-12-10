'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createFileViewerController, MEDIA_BYTES } = require('./file-viewer-main');

assert.equal(MEDIA_BYTES, 64 * 1024 * 1024, 'file-viewer media source-byte cap');

function fixture(t, { useDefaultRoots = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-file-viewer-')));
  const allowed = path.join(root, 'allowed'); fs.mkdirSync(allowed);
  const sender = Object.assign(new EventEmitter(), { id: 1, mainFrame: { url: 'http://127.0.0.1:3000/', framesInSubtree: [] } });
  const event = { sender, senderFrame: sender.mainFrame };
  const popup = Object.assign(new EventEmitter(), { id: 2, mainFrame: { url: 'http://127.0.0.1:3000/?cortexWindow=chat-popup&provider=codex&slug=s&sessionId=id' } });
  const channels = new Map();
  let selected = null;
  const opened = [];
  const revealed = [];
  const controller = createFileViewerController({
    ipcMain: { handle: (name, fn) => channels.set(name, fn), removeHandler: name => channels.delete(name) },
    dialog: { showOpenDialog: async () => ({ canceled: !selected, filePaths: selected ? [selected] : [] }) },
    shell: { openPath: async file => { opened.push(file); return ''; }, showItemInFolder: file => revealed.push(file) },
    getMainWindow: () => ({ webContents: sender, isDestroyed: () => false }),
    getAppUrl: () => 'http://127.0.0.1:3000/', isChatPopupSender: e => e.sender === popup,
    ...(useDefaultRoots ? {} : { allowedRoots: [allowed] }),
  });
  t.after(() => { controller.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, allowed, event, popup, channels, opened, revealed, dispose: () => controller.dispose(), select: file => { selected = file; },
    read: (input, e = event) => channels.get('file-viewer:read')(e, input),
    write: (name, bytes) => { const file = path.join(allowed, name); fs.writeFileSync(file, bytes); return file; } };
}

test('default policy reads files from the POSIX system temporary root', {
  skip: process.platform === 'win32',
}, t => {
  const f = fixture(t, { useDefaultRoots: true });
  const root = fs.mkdtempSync(path.join('/tmp', 'cortex-file-viewer-system-temp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'shared.md');
  fs.writeFileSync(file, '# Shared from system temp');
  const page = f.read({ path: file });
  assert.equal(page.kind, 'markdown');
  assert.equal(page.text, '# Shared from system temp');
  assert.equal(page.path, fs.realpathSync(file));
});

test('bounded UTF-8 pages preserve exact content and newline/byte offsets', t => {
  const f = fixture(t);
  const source = 'Bonjour 👋\n'.repeat(2300);
  const file = f.write('sample.tsx', source);
  let offset = 0; let joined = ''; let pages = 0;
  do {
    const page = f.read({ path: file, offset, maxBytes: 4000 });
    assert.equal(page.language, 'tsx'); assert.equal(page.kind, 'text');
    assert(page.text.length <= 200000); assert(page.text.split('\n').length <= 2000);
    assert.equal(page.lineCount, page.text.split('\n').length - 1);
    joined += page.text; offset = page.nextOffset; pages++;
  } while (offset !== null);
  assert.equal(joined, source); assert(pages > 1);
});

test('line limit, Unicode boundaries, UTF-16 BOMs and empty files', t => {
  const f = fixture(t);
  assert.equal(f.read({ path: f.write('many.py', 'a\n'.repeat(3000)) }).text.split('\n').length, 2000);
  const unicode = f.write('emoji.txt', '😀😀😀');
  const first = f.read({ path: unicode, maxBytes: 5 });
  assert.equal(first.text, '😀'); assert.equal(first.nextOffset, 4);
  assert.equal(f.read({ path: unicode, offset: 4, maxBytes: 5 }).text, '😀');
  const text = 'hello 世界\n';
  const little = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  const big = Buffer.from(little); big.swap16();
  assert.equal(f.read({ path: f.write('le.txt', little) }).text, text);
  assert.equal(f.read({ path: f.write('be.txt', big) }).text, text);
  assert.equal(f.read({ path: f.write('empty.txt', '') }).text, '');
  assert.equal(f.read({ path: f.write('bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])) }).text, text);
});

test('popular types classify; binary and invalid UTF-8 stay unsupported', t => {
  const f = fixture(t);
  for (const [extension, language] of Object.entries({ cpp: 'cpp', js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', py: 'python', go: 'go', rs: 'rust', java: 'java', json: 'json', yaml: 'yaml', sh: 'bash', css: 'css', sql: 'sql' })) {
    assert.equal(f.read({ path: f.write(`file.${extension}`, 'hello') }).language, language);
  }
  assert.equal(f.read({ path: f.write('file.md', '# Heading') }).kind, 'markdown');
  assert.equal(f.read({ path: f.write('binary.bin', Buffer.from([0, 1, 2])) }).kind, 'unsupported');
  assert.equal(f.read({ path: f.write('bad.txt', Buffer.from([0xff, 0x80])) }).kind, 'unsupported');
  for (const extension of ['png', 'jpg', 'webp', 'gif', 'svg', 'bmp']) {
    const result = f.read({ path: f.write(`image.${extension}`, 'image-fixture') });
    assert.equal(result.kind, 'image'); assert.equal(Buffer.from(result.base64, 'base64').toString(), 'image-fixture');
  }
  assert.equal(f.read({ path: f.write('file.pdf', '%PDF-1.7\nfixture') }).kind, 'pdf');
  assert.throws(() => f.read({ path: f.write('bad.pdf', '<script>bad</script>') }), /PDF header/);
});

test('trusted frame gate rejects foreign windows, subframes and navigated main/popups', t => {
  const f = fixture(t); const file = f.write('file.txt', 'safe');
  assert.throws(() => f.read({ path: file }, { ...f.event, senderFrame: { url: f.event.senderFrame.url } }), /trusted top frame/);
  const rogue = { id: 10, mainFrame: { url: 'http://127.0.0.1:3000/' } };
  assert.throws(() => f.read({ path: file }, { sender: rogue, senderFrame: rogue.mainFrame }), /only available/);
  const popupEvent = { sender: f.popup, senderFrame: f.popup.mainFrame };
  assert.equal(f.read({ path: file }, popupEvent).text, 'safe');
  f.popup.mainFrame.url = 'https://evil.example/?cortexWindow=chat-popup';
  assert.throws(() => f.read({ path: file }, popupEvent), /only available/);
  f.event.senderFrame.url = 'http://127.0.0.1:3000/foreign';
  assert.throws(() => f.read({ path: file }), /only available/);
});

test('canonical containment, symlinks and descriptors reject escape and directories', t => {
  const f = fixture(t); const outside = path.join(f.root, 'private.txt'); fs.writeFileSync(outside, 'outside');
  assert.throws(() => f.read({ path: path.join(f.allowed, 'missing.ts') }), /This file does not exist/);
  assert.throws(() => f.read({ path: outside }), /grant access/);
  const link = path.join(f.allowed, 'escape.txt'); fs.symlinkSync(outside, link);
  assert.throws(() => f.read({ path: link }), /grant access/);
  assert.throws(() => f.read({ path: f.allowed }), /regular files/);
  assert.throws(() => f.read({ path: 'relative.txt' }), /absolute/);
  assert.throws(() => f.read({ path: `${outside}\n` }), /Invalid file path/);
  assert.throws(() => f.read({ path: outside, offset: -1 }), /bounds/);
  assert.throws(() => f.read({ path: outside, maxBytes: 200001 }), /bounds/);
  const project = path.join(f.allowed, 'project'); fs.mkdirSync(project);
  const source = path.join(project, 'source.ts'); fs.writeFileSync(source, 'inside');
  assert.equal(f.read({ path: source, projectRoot: project }).text, 'inside');
  const externalProject = path.join(f.root, 'external-project'); fs.mkdirSync(externalProject);
  const externalSource = path.join(externalProject, 'source.ts'); fs.writeFileSync(externalSource, 'external project');
  assert.equal(f.read({ path: externalSource, projectRoot: externalProject }).text, 'external project');
  assert.throws(() => f.read({ path: outside, projectRoot: externalProject }), /grant access|outside the project/);
  const outsideProject = path.join(f.allowed, 'outside-project.ts'); fs.writeFileSync(outsideProject, 'outside project');
  const projectEscape = path.join(project, 'escape.ts'); fs.symlinkSync(outsideProject, projectEscape);
  assert.throws(() => f.read({ path: projectEscape, projectRoot: project }), /outside the project/);
});

test('picker grants exact file per sender, rejects replacement, clears on navigation', async t => {
  const f = fixture(t); const outside = path.join(f.root, 'chosen.txt'); fs.writeFileSync(outside, 'chosen');
  f.select(outside);
  assert.deepEqual(await f.channels.get('file-viewer:pick')(f.event), { path: outside });
  assert.equal(f.read({ path: outside }).text, 'chosen');
  assert.throws(() => f.read({ path: outside }, { sender: f.popup, senderFrame: f.popup.mainFrame }), /grant access/);
  await f.channels.get('file-viewer:open-external')(f.event, outside);
  assert.deepEqual(f.opened, [outside]);
  const replaced = path.join(f.root, 'replacement'); fs.writeFileSync(replaced, 'replaced'); fs.renameSync(replaced, outside);
  assert.throws(() => f.read({ path: outside }), /replaced/);
  await f.channels.get('file-viewer:pick')(f.event);
  f.event.sender.emit('did-start-navigation', {}, 'http://127.0.0.1:3000/', false, true);
  assert.throws(() => f.read({ path: outside }), /grant access/);
});

test('large sparse media is refused without full read and huge text is paged', t => {
  const f = fixture(t);
  const image = f.write('large.png', ''); fs.truncateSync(image, MEDIA_BYTES + 1);
  assert.throws(() => f.read({ path: image }), /64 MiB/);
  const text = f.write('large.txt', ''); fs.truncateSync(text, 2 ** 32);
  assert.equal(f.read({ path: text }).kind, 'unsupported');
  assert.throws(() => f.read({ path: text, offset: 2 ** 32 + 1 }), /changed/);
});

test('descriptor identity and post-read metadata reject replacement and in-place mutation', t => {
  const f = fixture(t); const file = f.write('mutable.txt', 'initial');
  const originalOpen = fs.openSync;
  let replaced = false;
  fs.openSync = function (target, ...args) {
    const fd = originalOpen.call(fs, target, ...args);
    if (target === file && !replaced) {
      replaced = true;
      const replacement = path.join(f.allowed, 'next.txt');
      fs.writeFileSync(replacement, 'replacement'); fs.renameSync(replacement, file);
    }
    return fd;
  };
  try { assert.throws(() => f.read({ path: file }), process.platform === 'win32' ? /changed while opening|EPERM/ : /changed while opening/); }
  finally { fs.openSync = originalOpen; }
  const originalRead = fs.readSync;
  let modified = false;
  fs.readSync = function (...args) {
    const count = originalRead.apply(fs, args);
    if (!modified) { modified = true; fs.appendFileSync(file, '!'); }
    return count;
  };
  try { assert.throws(() => f.read({ path: file }), /changed while reading/); }
  finally { fs.readSync = originalRead; }
});

test('PDF Escape delivery revalidates trusted owner, stays per window and cleans listeners', t => {
  const f = fixture(t); const file = f.write('file.txt', 'safe');
  const delivered = []; const popupDelivered = [];
  f.event.sender.send = channel => delivered.push(channel);
  f.popup.send = channel => popupDelivered.push(channel);
  f.read({ path: file }); f.read({ path: file });
  assert.equal(f.event.sender.listenerCount('before-input-event'), 1);
  const inputEvent = { preventDefault: () => assert.fail('Escape must retain native behavior') };
  f.event.sender.emit('before-input-event', inputEvent, { type: 'keyUp', key: 'Escape' });
  f.event.sender.emit('before-input-event', inputEvent, { type: 'keyDown', key: 'Enter' });
  assert.deepEqual(delivered, []);
  f.event.sender.emit('before-input-event', inputEvent, { type: 'keyDown', key: 'Escape' });
  assert.deepEqual(delivered, ['file-viewer:escape']); assert.deepEqual(popupDelivered, []);
  f.read({ path: file }, { sender: f.popup, senderFrame: f.popup.mainFrame });
  f.popup.emit('before-input-event', inputEvent, { type: 'keyDown', key: 'Escape' });
  assert.deepEqual(popupDelivered, ['file-viewer:escape']);
  f.popup.mainFrame.url = 'https://evil.example/';
  f.event.sender.mainFrame.url = 'http://127.0.0.1:3000/other';
  f.popup.emit('before-input-event', inputEvent, { type: 'keyDown', key: 'Escape' });
  f.event.sender.emit('before-input-event', inputEvent, { type: 'keyDown', key: 'Escape' });
  assert.equal(delivered.length, 1); assert.equal(popupDelivered.length, 1);
  f.popup.emit('destroyed');
  assert.equal(f.popup.listenerCount('before-input-event'), 0);
  assert.equal(f.popup.listenerCount('did-start-navigation'), 0);
  f.dispose();
  assert.equal(f.event.sender.listenerCount('before-input-event'), 0);
  assert.equal(f.event.sender.listenerCount('did-start-navigation'), 0);
  assert.equal(f.event.sender.listenerCount('destroyed'), 0);
});

test('PDF zoom is exact, trusted, bounded and targets one native viewer frame', async t => {
  const f = fixture(t);
  const zoom = (input, event = f.event) => f.channels.get('file-viewer:pdf-zoom')(event, input);
  const readZoom = (event = f.event) => f.channels.get('file-viewer:pdf-zoom-read')(event);
  let script = '';
  f.event.sender.mainFrame.framesInSubtree = [{
    url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html',
    executeJavaScript: async value => { script = value; return 125; },
  }];
  assert.deepEqual(await readZoom(), { zoom: 125 });
  assert.deepEqual(await zoom({ zoom: 125 }), { zoom: 125 });
  assert.match(script, /querySelectorAll\('cr-icon-button'\)/);
  assert.match(script, /current === 125/);
  await assert.rejects(() => zoom({ zoom: 49 }), /Invalid PDF zoom/);
  await assert.rejects(() => zoom({ zoom: 301 }), /Invalid PDF zoom/);
  await assert.rejects(() => zoom({ zoom: 125, extra: true }), /Invalid PDF zoom/);
  await assert.rejects(() => readZoom({ sender: f.popup, senderFrame: {} }), /trusted top frame/);
  await assert.rejects(() => zoom({ zoom: 125 }, { sender: f.popup, senderFrame: {} }), /trusted top frame/);
  f.event.sender.mainFrame.framesInSubtree = [];
  f.event.sender.isDestroyed = () => true;
  await assert.rejects(() => zoom({ zoom: 125 }), /not ready/);
  f.event.sender.isDestroyed = () => false;
  f.event.sender.mainFrame.framesInSubtree = [
    { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/one', executeJavaScript: async () => 125 },
    { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/two', executeJavaScript: async () => 125 },
  ];
  await assert.rejects(() => zoom({ zoom: 125 }), /not ready/);
});

test('Reveal selects a folder and rejects a path that is neither file nor folder', async t => {
  const f = fixture(t);
  const reveal = raw => f.channels.get('file-viewer:reveal')(f.event, raw);
  const canonical = fs.realpathSync(f.allowed);
  assert.deepEqual(reveal(f.allowed), { revealed: true, path: canonical });
  assert.deepEqual(f.revealed, [canonical]);
  if (process.platform !== 'win32') {
    const socketPath = path.join(fs.realpathSync(os.tmpdir()), `fv-${process.pid}.sock`);
    const server = net.createServer();
    t.after(() => server.close());
    await new Promise(resolve => server.listen(socketPath, resolve));
    assert.throws(() => reveal(socketPath), /existing file or folder/);
  }
  assert.equal(f.revealed.length, 1);
});

test('Reveal canonicalizes home/dot/symlink paths, has no read grant, and rejects subframes/missing files', t => {
  const f = fixture(t);
  const outside = path.join(f.root, 'outside.txt'); fs.writeFileSync(outside, 'private');
  const reveal = (raw, event = f.event) => f.channels.get('file-viewer:reveal')(event, raw);
  assert.deepEqual(reveal(path.join(f.allowed, '..', 'outside.txt')), { revealed: true, path: outside });
  assert.throws(() => f.read({ path: outside }), /grant access/);
  const link = path.join(f.allowed, 'linked.txt'); fs.symlinkSync(outside, link);
  assert.deepEqual(reveal(link), { revealed: true, path: outside });
  const originalHome = os.homedir;
  os.homedir = () => f.root;
  try { assert.deepEqual(reveal('~/outside.txt'), { revealed: true, path: outside }); }
  finally { os.homedir = originalHome; }
  assert.deepEqual(f.revealed, [outside, outside, outside]);
  assert.throws(() => reveal(outside, { ...f.event, senderFrame: { url: f.event.senderFrame.url } }), /trusted top frame/);
  assert.throws(() => reveal(path.join(f.root, 'missing.txt')), /ENOENT/);
  assert.equal(f.revealed.length, 3);
});
