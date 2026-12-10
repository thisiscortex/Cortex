'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 100 * 1024 * 1024;
const MAX_ASSET_COUNT = 256;
const HTML_EXTENSION = /\.html?$/i;
const URL_ATTRIBUTE = /(\b(?:src|href|poster)\s*=\s*)(["'])([^"']+)\2/gi;
const CSS_URL = /url\(\s*(["']?)([^)'"\s]+)\1\s*\)/gi;
const ASSET_NAME = /^[a-f0-9]{64}(?:\.[a-z0-9]{1,12})?$/i;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function within(child, root) {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function identity(stat) {
  return `${stat.dev}:${stat.ino}`;
}

function expandHome(raw) {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

function mimeFor(file) {
  return ({
    '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  })[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function readStableRegularFile(rawPath, limit, missingCode, invalidCode) {
  let lexical;
  try {
    const expanded = expandHome(rawPath);
    if (!path.isAbsolute(expanded)) fail('HTML preview requires an absolute file path.', invalidCode);
    lexical = path.resolve(expanded);
  } catch {
    fail('HTML preview requires a valid absolute file path.', invalidCode);
  }
  let requested;
  let initial;
  try {
    initial = fs.lstatSync(lexical);
    requested = fs.realpathSync(lexical);
  } catch {
    fail('HTML preview file was not found.', missingCode);
  }
  if (!initial.isFile() || initial.isSymbolicLink()) fail('HTML preview requires a regular, non-symlink file.', invalidCode);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd;
  try { fd = fs.openSync(lexical, flags); } catch { fail('HTML preview file could not be opened safely.', invalidCode); }
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile()) fail('HTML preview requires a regular file.', invalidCode);
    if (before.size > limit) fail('HTML preview file is too large.', 'HTML_PREVIEW_TOO_LARGE');
    const pathStat = fs.statSync(requested);
    if (identity(before) !== identity(pathStat) || fs.realpathSync(lexical) !== requested) {
      fail('The HTML preview file changed while opening.', invalidCode);
    }
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    const finalPathStat = fs.statSync(requested);
    if (identity(before) !== identity(after) || identity(after) !== identity(finalPathStat)
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || fs.realpathSync(lexical) !== requested) {
      fail('The HTML preview file changed while reading.', invalidCode);
    }
    return { canonical: requested, bytes };
  } finally {
    fs.closeSync(fd);
  }
}

function resolveHtmlPreviewPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 4096 || /[\0\r\n]/.test(rawPath)) {
    fail('HTML preview requires a file path.', 'HTML_PREVIEW_PATH_REQUIRED');
  }
  const expanded = expandHome(rawPath);
  if (!path.isAbsolute(expanded)) fail('HTML preview requires an absolute file path.', 'HTML_PREVIEW_PATH_REQUIRED');
  if (!HTML_EXTENSION.test(expanded)) fail('HTML preview accepts only .html or .htm files.', 'HTML_PREVIEW_EXTENSION_FORBIDDEN');
  const file = readStableRegularFile(expanded, MAX_HTML_BYTES, 'HTML_PREVIEW_NOT_FOUND', 'HTML_PREVIEW_TARGET_FORBIDDEN');
  if (!HTML_EXTENSION.test(file.canonical)) fail('HTML preview target must be an HTML file.', 'HTML_PREVIEW_TARGET_FORBIDDEN');
  return file.canonical;
}

function externalOrigin(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch { return null; }
}

function localReference(raw, sourceDirectory) {
  if (!raw || raw.startsWith('#') || /^(?:data|blob|javascript|mailto):/i.test(raw) || externalOrigin(raw)) return null;
  let supplied = raw.split('#')[0].split('?')[0];
  try { supplied = decodeURIComponent(supplied); } catch { return null; }
  if (supplied.startsWith('file://')) {
    try { supplied = new URL(supplied).pathname; } catch { return null; }
  }
  return path.resolve(sourceDirectory, supplied);
}

function captureHtmlPreviewSnapshot(rawPath) {
  const canonical = resolveHtmlPreviewPath(rawPath);
  const source = readStableRegularFile(canonical, MAX_HTML_BYTES, 'HTML_PREVIEW_NOT_FOUND', 'HTML_PREVIEW_TARGET_FORBIDDEN');
  let html;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(source.bytes); }
  catch { fail('HTML preview requires valid UTF-8.', 'HTML_PREVIEW_ENCODING_INVALID'); }
  const sourceDirectory = fs.realpathSync(path.dirname(canonical));
  const origins = new Set();
  const assetsByPath = new Map();
  let totalBytes = source.bytes.length;
  for (const match of html.matchAll(/https?:\/\/[^\s<>"'`\\)]+/gi)) {
    const origin = externalOrigin(match[0]);
    if (origin) origins.add(origin);
  }
  const capture = (reference) => {
    const origin = externalOrigin(reference);
    if (origin) { origins.add(origin); return reference; }
    const candidate = localReference(reference, sourceDirectory);
    if (!candidate) return reference;
    let canonicalAsset;
    try { canonicalAsset = fs.realpathSync(candidate); } catch { return reference; }
    // References outside the artifact folder are deliberately left unresolved.
    // Under the custom protocol they become a 404 instead of filesystem access.
    if (!within(canonicalAsset, sourceDirectory)) return reference;
    const prior = assetsByPath.get(canonicalAsset);
    if (prior) return `./assets/${prior.name}`;
    if (assetsByPath.size >= MAX_ASSET_COUNT) fail('HTML preview references too many local assets.', 'HTML_PREVIEW_TOO_LARGE');
    let asset;
    try { asset = readStableRegularFile(candidate, MAX_ASSET_BYTES, 'HTML_PREVIEW_ASSET_UNAVAILABLE', 'HTML_PREVIEW_ASSET_UNAVAILABLE'); }
    catch { return reference; }
    totalBytes += asset.bytes.length;
    if (totalBytes > MAX_SNAPSHOT_BYTES) fail('HTML preview snapshot is too large.', 'HTML_PREVIEW_TOO_LARGE');
    const extension = path.extname(canonicalAsset).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
    const name = `${crypto.createHash('sha256').update(asset.bytes).digest('hex')}${extension}`;
    const value = { name, bytes: asset.bytes, mime: mimeFor(canonicalAsset) };
    assetsByPath.set(canonicalAsset, value);
    return `./assets/${name}`;
  };
  html = html.replace(URL_ATTRIBUTE, (_whole, prefix, quote, reference) => `${prefix}${quote}${capture(reference)}${quote}`);
  html = html.replace(CSS_URL, (_whole, quote, reference) => `url(${quote}${capture(reference)}${quote})`);
  return { source: canonical, html, origins: [...origins].sort(), assets: [...assetsByPath.values()] };
}

function contentSecurityPolicy(snapshot) {
  const network = snapshot.origins.length ? ` ${snapshot.origins.join(' ')}` : '';
  return [
    `default-src 'self' data: blob:${network}`,
    `script-src 'self' 'unsafe-inline'${network}`,
    `style-src 'self' 'unsafe-inline'${network}`,
    `img-src 'self' data: blob:${network}`,
    `media-src 'self' data: blob:${network}`,
    `connect-src 'self'${network}`,
    `font-src 'self' data:${network}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function responseForHtmlPreview(snapshots, rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return new Response('Not found', { status: 404 }); }
  const snapshot = snapshots.get(url.hostname);
  if (!snapshot) return new Response('Not found', { status: 404 });
  let bytes;
  let contentType;
  if (url.pathname === '/' || url.pathname === '/index.html') {
    bytes = Buffer.from(snapshot.html, 'utf8');
    contentType = 'text/html; charset=utf-8';
  } else {
    const match = /^\/assets\/([^/]+)$/.exec(url.pathname);
    const asset = match && ASSET_NAME.test(match[1]) ? snapshot.assets.find((item) => item.name === match[1]) : null;
    if (!asset) return new Response('Not found', { status: 404 });
    bytes = asset.bytes;
    contentType = asset.mime;
  }
  return new Response(bytes, { headers: {
    'content-type': contentType,
    'content-security-policy': contentSecurityPolicy(snapshot),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  } });
}

module.exports = {
  captureHtmlPreviewSnapshot,
  contentSecurityPolicy,
  resolveHtmlPreviewPath,
  responseForHtmlPreview,
  within,
};
