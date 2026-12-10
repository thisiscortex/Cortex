'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONVERSATION_ID = /^appconv:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const HASH = /^[a-f0-9]{64}$/;
const ASSET = /^[a-f0-9]{64}(?:\.[a-z0-9]{1,12})?$/i;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);

function contentTypeFor(file) {
  const extension = path.extname(file).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.cjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  })[extension] || 'application/octet-stream';
}

function projectFileTarget(snapshotRoot, pathname) {
  if (!pathname.startsWith('/project/')) return null;
  let relative;
  try { relative = decodeURIComponent(pathname.slice('/project/'.length)); } catch { return null; }
  if (!relative || relative.length > 4096 || relative.includes('\\') || /[\u0000-\u001f\u007f]/.test(relative)
    || path.posix.isAbsolute(relative) || path.posix.normalize(relative) !== relative
    || relative === '..' || relative.startsWith('../')) return null;
  const root = path.join(snapshotRoot, 'project');
  const target = path.join(root, ...relative.split('/'));
  const escaped = path.relative(root, target);
  return !escaped || escaped === '..' || escaped.startsWith(`..${path.sep}`) || path.isAbsolute(escaped) ? null : target;
}

function resolveProjectDocument(root, app, rawPath) {
  if (!app || !HASH.test(app.snapshotHash || '') || typeof rawPath !== 'string'
    || !rawPath.trim() || rawPath !== rawPath.trim() || rawPath.length > 512
    || rawPath.includes('\\') || /[\u0000-\u001f\u007f?#]/.test(rawPath)) return null;
  let relative = rawPath.replace(/^\.\//, '').replace(/^\/project\//, '');
  try { relative = decodeURIComponent(relative); } catch { return null; }
  if (!relative || path.posix.isAbsolute(relative) || path.posix.normalize(relative) !== relative
    || relative === '..' || relative.startsWith('../') || !/\.html?$/i.test(relative)) return null;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(root, 'snapshots', app.snapshotHash, 'manifest.json'), 'utf8')); }
  catch { return null; }
  if (manifest?.version !== 2 || !Array.isArray(manifest.projectFiles)
    || !manifest.projectFiles.some((entry) => entry && entry.path === relative && /^text\/html\b/i.test(entry.mime || ''))) return null;
  return `/project/${relative.split('/').map((segment) => encodeURIComponent(segment)).join('/')}`;
}

function validId(value) {
  return typeof value === 'string' && ID.test(value);
}

function readIndex(root) {
  let value;
  try { value = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')); } catch { return []; }
  if (!value || value.version !== 1 || !Array.isArray(value.apps)) return [];
  return value.apps.flatMap((app) => {
    if (!app || !validId(app.id) || typeof app.title !== 'string' || !HASH.test(app.snapshotHash || '')) return [];
    if (!app.grant || ![1, 2, 3].includes(app.grant.level) || app.grant.hash !== app.snapshotHash) return [];
    const origins = Array.isArray(app.externalOrigins) ? app.externalOrigins.flatMap((origin) => {
      try {
        const parsed = new URL(origin);
        return ['http:', 'https:'].includes(parsed.protocol) ? [parsed.origin] : [];
      } catch { return []; }
    }) : [];
    return [{ ...app, externalOrigins: [...new Set(origins)] }];
  });
}

function readApp(root, id) {
  if (!validId(id)) return null;
  return readIndex(root).find((app) => app.id === id) || null;
}

function bounded(value, limit) {
  return typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);
}

function readConversationReference(file, appId) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const match = CONVERSATION_ID.exec(value?.sessionId || '');
    if (value?.version !== 1 || value.appId !== appId || !validId(value.appId) || !match
      || path.basename(file) !== `${match[1]}.json` || !PROVIDERS.has(value.provider)
      || !bounded(value.slug, 8 * 1024) || !bounded(value.cwd, 16 * 1024) || !path.isAbsolute(value.cwd)
      || !bounded(value.transcriptPath, 24 * 1024) || !path.isAbsolute(value.transcriptPath)
      || !bounded(value.projectName, 120) || !bounded(value.title, 512)
      || !Number.isFinite(Date.parse(value.createdAt)) || !Number.isFinite(Date.parse(value.updatedAt))) return null;
    const expected = path.join(value.cwd, '.cortex', 'app-conversations', `${match[1]}.json`);
    if (path.resolve(value.transcriptPath) !== path.resolve(expected)) return null;
    const transcript = fs.lstatSync(value.transcriptPath);
    if (!transcript.isFile() || transcript.isSymbolicLink() || transcript.size > 16 * 1024 * 1024) return null;
    return value;
  } catch { return null; }
}

function latestAppConversation(root, appId) {
  if (!validId(appId)) return null;
  const directory = path.join(root, 'conversations');
  let files;
  try { files = fs.readdirSync(directory).filter((name) => name.endsWith('.json')); }
  catch { return null; }
  return files.flatMap((name) => {
    const reference = readConversationReference(path.join(directory, name), appId);
    return reference ? [reference] : [];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] || null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripJavaScriptNonCode(source) {
  let result = '';
  let state = 'code';
  let escaped = false;
  let regexClass = false;
  let previousSignificant = '';
  const regexPrefix = /[=(:,!\[\{;?+*\-~%^&|<>]/;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1] || '';
    if (state === 'line') {
      if (char === '\n') { state = 'code'; result += '\n'; } else result += ' ';
      continue;
    }
    if (state === 'block') {
      if (char === '*' && next === '/') { result += '  '; index += 1; state = 'code'; }
      else result += char === '\n' ? '\n' : ' ';
      continue;
    }
    if (['single', 'double', 'template'].includes(state)) {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      result += char === '\n' ? '\n' : ' ';
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) state = 'code';
      continue;
    }
    if (state === 'regex') {
      result += char === '\n' ? '\n' : ' ';
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '[') regexClass = true;
      else if (char === ']') regexClass = false;
      else if (char === '/' && !regexClass) state = 'code';
      continue;
    }
    if (char === '/' && next === '/') { result += '  '; index += 1; state = 'line'; continue; }
    if (char === '/' && next === '*') { result += '  '; index += 1; state = 'block'; continue; }
    if (char === "'") { result += ' '; state = 'single'; continue; }
    if (char === '"') { result += ' '; state = 'double'; continue; }
    if (char === '`') { result += ' '; state = 'template'; continue; }
    if (char === '/' && (!previousSignificant || regexPrefix.test(previousSignificant))) {
      result += ' '; state = 'regex'; regexClass = false; continue;
    }
    result += char;
    if (!/\s/.test(char)) previousSignificant = char;
  }
  return result;
}

function executableJavaScript(html) {
  const sources = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) sources.push(match[1]);
  for (const match of html.matchAll(/\son[a-z][\w:-]*\s*=\s*(["'])([\s\S]*?)\1/gi)) sources.push(match[2]);
  return stripJavaScriptNonCode(sources.join('\n'));
}

function snapshotUsesCortexLlm(root, app) {
  if (!app || !HASH.test(app.snapshotHash || '')) return false;
  const target = path.join(root, 'snapshots', app.snapshotHash, 'index.html');
  let html;
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_HTML_BYTES) return false;
    html = fs.readFileSync(target, 'utf8');
  } catch { return false; }
  const executable = executableJavaScript(html);
  const aliases = new Set(['cortexApp']);
  for (const match of executable.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:window\s*\.\s*)?cortexApp\b/gi)) aliases.add(match[1]);
  const owner = `(?:${[...aliases].map(escapeRegex).join('|')})`;
  return new RegExp(`(?:window\\s*\\.\\s*)?${owner}\\s*(?:\\?\\s*)?\\.\\s*llm\\s*(?:\\?\\s*)?\\.\\s*invoke\\s*\\(`, 'i').test(executable);
}

function contentSecurityPolicy(app) {
  const origins = app.externalOrigins.join(' ');
  const network = origins ? ` ${origins}` : '';
  if (app.grant.level === 3) {
    return [
      "default-src 'self' data: blob:",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob:${network}`,
      `media-src 'self' data: blob:${network}`,
      `connect-src 'self'${network}`,
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  }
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

function responseFor(root, rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { return new Response('Not found', { status: 404 }); }
  const id = url.hostname;
  const app = readApp(root, id);
  if (!app) return new Response('Not found', { status: 404 });
  const snapshots = path.join(root, 'snapshots', app.snapshotHash);
  let target;
  let contentType;
  if (url.pathname === '/' || url.pathname === '/index.html') {
    target = path.join(snapshots, 'index.html');
    contentType = 'text/html; charset=utf-8';
  } else if (url.pathname.startsWith('/project/')) {
    target = projectFileTarget(snapshots, url.pathname);
    if (!target) return new Response('Not found', { status: 404 });
    contentType = contentTypeFor(target);
  } else {
    const match = /^\/assets\/([^/]+)$/.exec(url.pathname);
    if (!match || !ASSET.test(match[1])) return new Response('Not found', { status: 404 });
    target = path.join(snapshots, 'assets', match[1]);
    contentType = contentTypeFor(match[1]);
  }
  let bytes;
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) return new Response('Not found', { status: 404 });
    bytes = fs.readFileSync(target);
  } catch { return new Response('Not found', { status: 404 }); }
  return new Response(bytes, {
    headers: {
      'content-type': contentType,
      'content-security-policy': contentSecurityPolicy(app),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

module.exports = { contentSecurityPolicy, latestAppConversation, readApp, readIndex, resolveProjectDocument, responseFor, snapshotUsesCortexLlm, validId };
