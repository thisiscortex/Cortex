'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');
const { iconSvg, renderMacIconPngs } = require('./installed-app-icon');

function safeTitle(value) {
  return String(value || 'Installed App').replace(/[\0-\x1f\x7f/:\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Installed App';
}

function safeMacPathTitle(value) {
  return safeTitle(value).normalize('NFD');
}

function safeMacBundleName(value) {
  return safeMacPathTitle(value);
}

const GLYPHS = {
  A:'011101000110001111111000110001',B:'111101000110001111101000111110',C:'011111000010000100001000001111',D:'111101000110001100011000111110',E:'111111000010000111101000011111',F:'111111000010000111101000010000',G:'011111000010000101111000101111',H:'100011000110001111111000110001',I:'111110010000100001000010011111',J:'001110001000010000101001001100',K:'100011001010100110001010010001',L:'100001000010000100001000011111',M:'100011101110101101011000110001',N:'100011100110101100111000110001',O:'011101000110001100011000101110',P:'111101000110001111101000010000',Q:'011101000110001101011001001101',R:'111101000110001111101010010001',S:'011111000001000011100000111110',T:'111110010000100001000010000100',U:'100011000110001100011000101110',V:'100011000110001100010101000100',W:'100011000110101101011010101010',X:'100010101000100001000101010001',Y:'100010101000100001000010000100',Z:'111110001000100010001000011111',
  0:'01110100011001110101110011000101110',1:'00100011000010000100001000010001110',2:'01110100010000100010001000100011111',3:'11110000010000101110000010000111110',4:'00010001100101010010111110001000010',5:'11111100001111000001000011000101110',6:'00110010001000011110100011000101110',7:'11111000010001000100010000100001000',8:'01110100011000101110100011000101110',9:'01110100011000101111000010001001100',
};

let crcTable;
function crc32(buffer) {
  crcTable ||= Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0); name.copy(chunk, 4); data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length);
  return chunk;
}

function pngBytes(_nativeImage, icon, size = 512) {
  const background = /^#[a-f0-9]{6}$/i.test(icon?.background || '') ? icon.background : '#6d5dfc';
  const rgb = [1, 3, 5].map((offset) => Number.parseInt(background.slice(offset, offset + 2), 16));
  const accent = /^#[a-f0-9]{6}$/i.test(icon?.accent || '') ? icon.accent : '#ffffff';
  const foreground = [1, 3, 5].map((offset) => Number.parseInt(accent.slice(offset, offset + 2), 16));
  // The bitmap font has no accents: draw the base letter rather than dropping it.
  const glyph = String(icon?.glyph || 'A').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'D')
    .replace(/[^A-Z0-9]/gi, '').slice(0, 2).toUpperCase() || 'A';
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const radius = Math.round(size * 0.22);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x += 1) {
      const cornerX = x < radius ? radius : x >= size - radius ? size - radius - 1 : x;
      const cornerY = y < radius ? radius : y >= size - radius ? size - radius - 1 : y;
      const inside = (x - cornerX) ** 2 + (y - cornerY) ** 2 <= radius ** 2;
      const offset = y * stride + 1 + x * 4;
      if (inside) { raw[offset] = rgb[0]; raw[offset + 1] = rgb[1]; raw[offset + 2] = rgb[2]; raw[offset + 3] = 255; }
    }
  }
  const paint = (x, y) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const offset = Math.floor(y) * stride + 1 + Math.floor(x) * 4;
    raw[offset] = foreground[0]; raw[offset + 1] = foreground[1]; raw[offset + 2] = foreground[2]; raw[offset + 3] = 255;
  };
  const circle = (cx, cy, radius) => {
    for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y += 1) for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) paint(x, y);
    }
  };
  const line = (x1, y1, x2, y2, width) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
    for (let step = 0; step <= steps; step += 1) circle(x1 + (x2 - x1) * step / steps, y1 + (y2 - y1) * step / steps, width / 2);
  };
  const rect = (x, y, width, height) => {
    for (let py = Math.floor(y); py < Math.ceil(y + height); py += 1) for (let px = Math.floor(x); px < Math.ceil(x + width); px += 1) paint(px, py);
  };
  const unit = size / 64;
  const stroke = Math.max(2, 4 * unit);
  const symbol = icon?.symbol || 'letters';
  if (symbol === 'spark') {
    line(32 * unit, 9 * unit, 32 * unit, 55 * unit, stroke); line(9 * unit, 32 * unit, 55 * unit, 32 * unit, stroke); circle(32 * unit, 32 * unit, 9 * unit);
  } else if (symbol === 'wallet') {
    line(12 * unit, 17 * unit, 52 * unit, 17 * unit, stroke); line(12 * unit, 49 * unit, 52 * unit, 49 * unit, stroke); line(12 * unit, 17 * unit, 12 * unit, 49 * unit, stroke); line(52 * unit, 17 * unit, 52 * unit, 49 * unit, stroke); rect(37 * unit, 27 * unit, 17 * unit, 13 * unit); circle(43 * unit, 33.5 * unit, 1.5 * unit);
  } else if (symbol === 'chart') {
    rect(11 * unit, 36 * unit, 9 * unit, 16 * unit); rect(27 * unit, 25 * unit, 9 * unit, 27 * unit); rect(43 * unit, 13 * unit, 9 * unit, 39 * unit); line(11 * unit, 29 * unit, 25 * unit, 19 * unit, stroke); line(25 * unit, 19 * unit, 38 * unit, 24 * unit, stroke); line(38 * unit, 24 * unit, 53 * unit, 11 * unit, stroke);
  } else if (symbol === 'orbit') {
    for (let angle = 0; angle < Math.PI * 2; angle += 0.02) {
      const x = 23 * Math.cos(angle), y = 11 * Math.sin(angle), rotation = -0.49;
      circle((32 + x * Math.cos(rotation) - y * Math.sin(rotation)) * unit, (32 + x * Math.sin(rotation) + y * Math.cos(rotation)) * unit, stroke / 2);
    }
    circle(32 * unit, 32 * unit, 7 * unit); circle(51 * unit, 20 * unit, 4 * unit);
  } else if (symbol === 'grid') {
    rect(11 * unit, 11 * unit, 17 * unit, 17 * unit); rect(36 * unit, 11 * unit, 17 * unit, 17 * unit); rect(11 * unit, 36 * unit, 17 * unit, 17 * unit); rect(36 * unit, 36 * unit, 17 * unit, 17 * unit);
  } else if (symbol === 'pulse') {
    [[7,34,20,34],[20,34,26,18],[26,18,36,49],[36,49,43,34],[43,34,57,34]].forEach(([a,b,c,d]) => line(a * unit, b * unit, c * unit, d * unit, stroke));
  } else if (symbol === 'shield') {
    [[32,8,51,16],[51,16,51,30],[51,30,45,43],[45,43,32,56],[32,56,19,43],[19,43,13,30],[13,30,13,16],[13,16,32,8]].forEach(([a,b,c,d]) => line(a * unit, b * unit, c * unit, d * unit, stroke));
  } else if (symbol === 'code') {
    [[25,18,12,32],[12,32,25,46],[39,18,52,32],[52,32,39,46],[36,12,28,52]].forEach(([a,b,c,d]) => line(a * unit, b * unit, c * unit, d * unit, stroke));
  }
  if (symbol !== 'letters') {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', header), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
  }
  const scale = Math.max(1, Math.floor(size / (glyph.length === 1 ? 9 : 15)));
  const gap = scale * 2;
  const textWidth = glyph.length * 5 * scale + (glyph.length - 1) * gap;
  const startX = Math.floor((size - textWidth) / 2);
  const startY = Math.floor((size - 7 * scale) / 2);
  for (const [glyphIndex, character] of [...glyph].entries()) {
    const pattern = (GLYPHS[character] || GLYPHS.A).padEnd(35, '0').slice(0, 35);
    for (let row = 0; row < 7; row += 1) for (let column = 0; column < 5; column += 1) {
      if (pattern[row * 5 + column] !== '1') continue;
      for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) {
        const x = startX + glyphIndex * (5 * scale + gap) + column * scale + dx;
        const y = startY + row * scale + dy;
        const offset = y * stride + 1 + x * 4;
        raw[offset] = foreground[0]; raw[offset + 1] = foreground[1]; raw[offset + 2] = foreground[2]; raw[offset + 3] = 255;
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG files for a bundle icon: drawn by macOS, with the built-in bitmap as the fallback. */
async function writeIconPngs(icon, outputs, exec, platform = process.platform) {
  if (platform === 'darwin') {
    try { await renderMacIconPngs(icon, outputs, exec); return; }
    catch (error) { console.warn('[installed-apps] macOS could not draw the app icon:', String(error?.message || error).slice(0, 500)); }
  }
  for (const output of outputs) fs.writeFileSync(output.file, pngBytes(null, icon, output.size), { mode: 0o600 });
}

const ICONSET_SIZES = [
  ['icon_16x16.png', 16], ['icon_16x16@2x.png', 32], ['icon_32x32.png', 32], ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128], ['icon_128x128@2x.png', 256], ['icon_256x256.png', 256], ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512], ['icon_512x512@2x.png', 1024],
];

const iconsetOutputs = (directory) => ICONSET_SIZES.map(([name, size]) => ({ file: path.join(directory, name), size }));

function icoBytes(png) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
  header[6] = 0; header[7] = 0; header[8] = 0; header[9] = 0;
  header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
  return Buffer.concat([header, png]);
}

function rootFor(productName, platform = process.platform) {
  if (platform === 'darwin') return path.join(os.homedir(), 'Applications', `${productName} Apps`);
  if (platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${productName} Apps`);
  return path.join(os.homedir(), '.local', 'share', 'applications');
}

function removeLaunchers(record, productName, platform = process.platform, rootOverride = null) {
  const root = rootOverride || rootFor(productName, platform);
  if (/^[0-9a-f-]{36}$/i.test(record.id)) fs.rmSync(path.join(root, record.id), { recursive: true, force: true });
  let entries = [];
  try { entries = fs.readdirSync(root); } catch { return; }
  const suffix = `--${record.id}`;
  for (const name of entries) {
    const stem = name.replace(/\.(?:app|lnk|desktop)$/i, '');
    if (!stem.endsWith(suffix)) continue;
    fs.rmSync(path.join(root, name), { recursive: true, force: true });
  }
}

function execFilePromise(command, args) {
  return new Promise((resolve, reject) => execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
  }));
}

async function registerMacApplicationBundle(bundle, bundleId, exec = execFilePromise) {
  if (!path.isAbsolute(bundle) || !bundle.endsWith('.app') || typeof bundleId !== 'string' || !bundleId) {
    throw new Error('The macOS application registration request is invalid.');
  }
  await exec('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', bundle]).catch(() => undefined);
  await exec('/usr/bin/touch', [bundle]);
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  await exec(lsregister, ['-f', bundle]);
  try { await exec('/usr/bin/mdimport', ['-i', bundle]); }
  catch { return { launchServicesRegistered: true, spotlightIndexed: false }; }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const metadata = await exec('/usr/bin/mdls', ['-raw', '-name', 'kMDItemCFBundleIdentifier', bundle]).catch(() => ({ stdout: '' }));
    if (String(metadata.stdout || '').trim() === bundleId) {
      return { launchServicesRegistered: true, spotlightIndexed: true };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { launchServicesRegistered: true, spotlightIndexed: false };
}

async function createMacLauncher(record, options) {
  const root = options.launcherRoot || rootFor(options.productName, 'darwin');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const owner = path.join(root, record.id);
  const bundle = path.join(owner, `${safeMacPathTitle(record.title)}.app`);
  const hostExecutable = options.hostExecutable || process.execPath;
  const hostBundle = options.hostBundle || path.dirname(path.dirname(path.dirname(hostExecutable)));
  if (!hostBundle.endsWith('.app') || !fs.existsSync(path.join(hostBundle, 'Contents', 'Info.plist'))) {
    throw new Error('A packaged Cortex app is required to create an independent macOS app.');
  }
  const hostStat = fs.statSync(hostExecutable);
  const hostRevision = [fs.realpathSync(hostBundle), hostStat.dev, hostStat.ino, hostStat.size, hostStat.mtimeMs].join(':');
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(bundle, 'Contents', 'Resources', 'installed-app-shell.json'), 'utf8'));
    if (marker.version === 4 && marker.id === record.id && marker.title === record.title
      && marker.hostRevision === hostRevision && JSON.stringify(marker.icon) === JSON.stringify(record.icon)
      && fs.statSync(path.join(bundle, 'Contents', 'Resources', 'AppIcon.icns')).size > 1024) {
      if (options.verifyBundle !== false) await execFilePromise('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
      if (options.registerBundle !== false) await registerMacApplicationBundle(bundle, `${options.appId}.installed-app.${record.id}`);
      return bundle;
    }
  } catch { /* Migrate or repair the launcher below. */ }
  removeLaunchers(record, options.productName, 'darwin', root);
  fs.mkdirSync(owner, { recursive: true, mode: 0o700 });
  await execFilePromise('/bin/cp', ['-cR', hostBundle, bundle]);
  const contents = path.join(bundle, 'Contents');
  const macos = path.join(contents, 'MacOS');
  const resources = path.join(contents, 'Resources');
  // Electron derives helper paths from CFBundleName. Use the same macOS NFD
  // normalization for that plist value, the launcher path and every helper.
  // A composed plist name paired with decomposed APFS helper paths makes
  // Electron 45 fail during native startup before JavaScript can recover.
  const internalBundleName = safeMacBundleName(record.title);
  const iconset = path.join(owner, 'AppIcon.iconset');
  fs.mkdirSync(iconset, { mode: 0o700 });
  await writeIconPngs(record.icon, iconsetOutputs(iconset));
  await execFilePromise('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(resources, 'AppIcon.icns')]);
  fs.rmSync(iconset, { recursive: true, force: true });
  fs.writeFileSync(path.join(resources, 'installed-app-shell.json'), `${JSON.stringify({ version: 4, id: record.id, title: record.title, icon: record.icon, hostRevision })}\n`, { mode: 0o600 });
  for (const entry of fs.readdirSync(resources, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.endsWith('.lproj')) fs.rmSync(path.join(resources, entry.name, 'InfoPlist.strings'), { force: true });
  }
  const info = path.join(contents, 'Info.plist');
  const plistValues = [
    ['CFBundleDisplayName', 'string', record.title],
    ['CFBundleName', 'string', internalBundleName],
    ['CFBundleIdentifier', 'string', `${options.appId}.installed-app.${record.id}`],
    ['CFBundleIconFile', 'string', 'AppIcon'],
    ['CFBundleShortVersionString', 'string', '1.0'],
    ['CFBundleVersion', 'string', '1'],
    ['LSHasLocalizedDisplayName', 'bool', 'NO'],
  ];
  for (const [key, type, value] of plistValues) await execFilePromise('/usr/bin/plutil', ['-replace', key, `-${type}`, value, info]);
  await execFilePromise('/usr/bin/plutil', ['-remove', 'LSUIElement', info]).catch(() => undefined);
  fs.rmSync(path.join(contents, '_CodeSignature'), { recursive: true, force: true });
  const entitlements = path.join(owner, 'installed-app-entitlements.plist');
  fs.writeFileSync(entitlements, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>\n`, { mode: 0o600 });
  const helperRoot = path.join(contents, 'Frameworks');
  const helperBase = path.basename(hostExecutable);
  const displayBase = internalBundleName;
  for (const suffix of ['', ' (Renderer)', ' (GPU)', ' (Plugin)']) {
    const oldName = `${helperBase} Helper${suffix}`;
    const newName = `${displayBase} Helper${suffix}`;
    const oldBundle = path.join(helperRoot, `${oldName}.app`);
    const newBundle = path.join(helperRoot, `${newName}.app`);
    if (!fs.existsSync(oldBundle)) throw new Error(`Packaged helper is missing: ${oldName}.app`);
    fs.renameSync(oldBundle, newBundle);
    const oldExecutable = path.join(newBundle, 'Contents', 'MacOS', oldName);
    const newExecutable = path.join(newBundle, 'Contents', 'MacOS', newName);
    fs.renameSync(oldExecutable, newExecutable);
    const helperInfo = path.join(newBundle, 'Contents', 'Info.plist');
    const helperIdSuffix = suffix.replace(/[()\s]/g, '').toLowerCase();
    for (const [key, value] of [
      ['CFBundleDisplayName', newName], ['CFBundleExecutable', newName], ['CFBundleName', newName],
      ['CFBundleIdentifier', `${options.appId}.installed-app.${record.id}.helper${helperIdSuffix ? `.${helperIdSuffix}` : ''}`],
    ]) await execFilePromise('/usr/bin/plutil', ['-replace', key, '-string', value, helperInfo]);
    fs.rmSync(path.join(newBundle, 'Contents', '_CodeSignature'), { recursive: true, force: true });
    await execFilePromise('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, newBundle]);
  }
  const executable = path.join(macos, path.basename(hostExecutable));
  await execFilePromise('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, executable]);
  await execFilePromise('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, bundle]);
  fs.rmSync(entitlements, { force: true });
  if (options.verifyBundle !== false) await execFilePromise('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  if (options.registerBundle !== false) await registerMacApplicationBundle(bundle, `${options.appId}.installed-app.${record.id}`);
  return bundle;
}

function windowsLauncherArguments(id, hostAppPath, developmentShell = false, productId) {
  // Electron development needs its app entry before the shell selector. Quote
  // using Windows argv rules; this string is never passed through cmd/PowerShell.
  const entry = hostAppPath
    ? `"${hostAppPath.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}" `
    : '';
  const product = hostAppPath && (productId === 'cortex' || productId === 'w3i') ? ` --installed-app-product=${productId}` : '';
  return `${entry}--installed-app-shell=${id}${developmentShell ? ' --installed-app-development' : ''}${product}`;
}

async function createWindowsLauncher(record, options) {
  const root = options.launcherRoot || rootFor(options.productName, 'win32');
  fs.mkdirSync(root, { recursive: true });
  removeLaunchers(record, options.productName, 'win32', root);
  const owner = path.join(root, record.id);
  fs.mkdirSync(owner, { recursive: true });
  let stem = safeTitle(record.title).replace(/[<>"|?*]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '') || 'Installed App';
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(stem)) stem = `App ${stem}`;
  const shortcut = path.join(owner, `${stem}.lnk`);
  const icon = path.join(owner, 'AppIcon.ico');
  fs.writeFileSync(icon, icoBytes(pngBytes(options.nativeImage, record.icon)));
  const executable = options.hostExecutable || process.execPath;
  const shell = options.shell || require('electron').shell;
  if (!shell?.writeShortcutLink?.(shortcut, 'create', {
    target: executable,
    args: windowsLauncherArguments(record.id, options.hostAppPath, options.developmentShell, options.productId),
    cwd: path.dirname(executable),
    icon,
    iconIndex: 0,
    appUserModelId: `${options.appId}.installed-app.${record.id}`,
    description: record.title,
  })) throw new Error('Windows could not create the installed app shortcut.');
  return shortcut;
}

async function createLauncher(record, options) {
  if (process.platform === 'darwin') return createMacLauncher(record, options);
  if (process.platform === 'win32') return createWindowsLauncher(record, options);
  return null;
}

module.exports = {
  iconsetOutputs,
  writeIconPngs,
  createLauncher,
  iconSvg,
  pngBytes,
  registerMacApplicationBundle,
  removeLaunchers,
  rootFor,
  safeMacBundleName,
  safeMacPathTitle,
  safeTitle,
  windowsLauncherArguments,
};
