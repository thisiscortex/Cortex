import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InstalledAppError } from './errors';
import { installedAppSnapshotDirectory } from './paths';
import type { InstalledAppSnapshot } from './types';
import { createHostedProjectGraph } from './hosted-project-graph';

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 100 * 1024 * 1024;
const MAX_ASSET_COUNT = 256;
const URL_ATTRIBUTE = /(\b(?:src|href|poster)\s*=\s*)(["'])([^"']+)\2/gi;
const CSS_URL = /url\(\s*(["']?)([^)'"\s]+)\1\s*\)/gi;

function sha256(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function identity(stat: fs.Stats): string {
  return `${stat.dev}:${stat.ino}`;
}

function expandHome(raw: string): string {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

function readStableRegularFile(
  rawPath: string,
  limit: number,
  options: { missing: string; invalid: string; tooLarge: string },
): { canonical: string; bytes: Buffer; stat: fs.Stats } {
  const expanded = expandHome(rawPath);
  if (!path.isAbsolute(expanded)) throw new InstalledAppError(options.invalid, 'installed_app_path_invalid');
  const resolved = path.resolve(expanded);
  let initial: fs.Stats;
  let canonical: string;
  try {
    initial = fs.lstatSync(resolved);
    canonical = fs.realpathSync(resolved);
  } catch {
    throw new InstalledAppError(options.missing, 'installed_app_not_found', 404);
  }
  if (!initial.isFile() || initial.isSymbolicLink()) {
    throw new InstalledAppError(options.invalid, 'installed_app_path_forbidden', 403);
  }
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd: number;
  try { fd = fs.openSync(resolved, flags); } catch {
    throw new InstalledAppError(options.invalid, 'installed_app_path_forbidden', 403);
  }
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile()) throw new InstalledAppError(options.invalid, 'installed_app_path_forbidden', 403);
    if (before.size > limit) throw new InstalledAppError(options.tooLarge, 'installed_app_too_large', 413);
    const pathStat = fs.statSync(canonical);
    if (identity(before) !== identity(pathStat) || fs.realpathSync(resolved) !== canonical) {
      throw new InstalledAppError('The HTML artifact changed while opening.', 'installed_app_path_changed', 409);
    }
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    const finalPathStat = fs.statSync(canonical);
    if (identity(before) !== identity(after) || identity(after) !== identity(finalPathStat)
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || fs.realpathSync(resolved) !== canonical) {
      throw new InstalledAppError('The HTML artifact changed while reading.', 'installed_app_path_changed', 409);
    }
    return { canonical, bytes, stat: after };
  } finally {
    fs.closeSync(fd);
  }
}

function mimeFor(file: string): string {
  switch (path.extname(file).toLowerCase()) {
    case '.css': return 'text/css; charset=utf-8';
    case '.js': case '.mjs': return 'text/javascript; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.svg': return 'image/svg+xml';
    case '.png': return 'image/png';
    case '.jpg': case '.jpeg': return 'image/jpeg';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.woff': return 'font/woff';
    case '.woff2': return 'font/woff2';
    case '.ttf': return 'font/ttf';
    case '.mp3': return 'audio/mpeg';
    case '.wav': return 'audio/wav';
    case '.mp4': return 'video/mp4';
    case '.webm': return 'video/webm';
    default: return 'application/octet-stream';
  }
}

function externalOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch { return null; }
}

function vendorUrl(raw: string, allowed: ReadonlySet<string>): URL {
  let url: URL;
  try { url = new URL(raw); } catch {
    throw new InstalledAppError('An external asset URL is invalid.', 'installed_app_origin_forbidden', 403);
  }
  if (url.protocol !== 'https:' || url.username || url.password || !allowed.has(url.origin)) {
    throw new InstalledAppError('Level-3 executable assets require an approved HTTPS origin.', 'installed_app_origin_forbidden', 403);
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const privateLiteral = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
    || /^127\./.test(host) || /^10\./.test(host) || /^169\.254\./.test(host) || /^192\.168\./.test(host)
    || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) || host === '::1' || /^f[cd][0-9a-f]*:/i.test(host) || /^fe[89ab][0-9a-f]*:/i.test(host);
  if (privateLiteral) throw new InstalledAppError('Private and local hosts cannot be vendored into a level-3 app.', 'installed_app_origin_forbidden', 403);
  return url;
}

async function readBoundedResponse(response: Response, limit: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new InstalledAppError('An external asset exceeds 20 MiB.', 'installed_app_too_large', 413);
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new InstalledAppError('An external asset exceeds 20 MiB.', 'installed_app_too_large', 413);
      }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, total);
}

function localReference(raw: string, sourceDirectory: string): string | null {
  if (!raw || raw.startsWith('#') || /^(?:data|blob|javascript|mailto):/i.test(raw) || externalOrigin(raw)) return null;
  let supplied = raw.split('#')[0].split('?')[0];
  try { supplied = decodeURIComponent(supplied); } catch { return null; }
  if (supplied.startsWith('file://')) {
    try { supplied = new URL(supplied).pathname; } catch { return null; }
  }
  return path.resolve(sourceDirectory, supplied);
}

function titleFromHtml(html: string, file: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title = match?.[1]?.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  return (title || path.basename(file, path.extname(file))).slice(0, 80) || 'Untitled app';
}

function completeDocument(html: string, title: string): string {
  if (/<!doctype\b|<html\b|<body\b/i.test(html)) return html;
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/[<&]/g, '')}</title></head><body>${html}</body></html>`;
}

export function resolveInstalledAppHtmlPath(rawPath: unknown): string {
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 4096 || /[\0\r\n]/.test(rawPath)) {
    throw new InstalledAppError('An installed app needs an HTML file path.', 'installed_app_path_invalid');
  }
  const expanded = expandHome(rawPath);
  if (!path.isAbsolute(expanded) || !/\.html?$/i.test(expanded)) {
    throw new InstalledAppError('Only absolute HTML artifact paths can be installed as apps.', 'installed_app_path_invalid');
  }
  const file = readStableRegularFile(expanded, MAX_HTML_BYTES, {
    missing: 'That HTML artifact was not found.',
    invalid: 'The HTML artifact must be a regular, non-symlink file.',
    tooLarge: 'That HTML artifact exceeds 5 MiB.',
  });
  if (!/\.html?$/i.test(file.canonical)) {
    throw new InstalledAppError('Only HTML artifacts can be installed as apps.', 'installed_app_path_invalid');
  }
  return file.canonical;
}

function snapshotDigest(
  html: string,
  assets: InstalledAppSnapshot['assets'],
  projectFiles: NonNullable<InstalledAppSnapshot['projectFiles']> = [],
): string {
  const digest = crypto.createHash('sha256');
  if (projectFiles.length) {
    digest.update('cortex-hosted-project-v1\0').update(html);
    for (const file of projectFiles) digest.update('\0').update(file.path).update('\0').update(file.bytes);
  } else {
    // Compatibility invariant: retain the exact pre-project snapshot digest.
    digest.update(html);
    for (const asset of assets) digest.update('\0').update(asset.name).update('\0').update(asset.bytes);
  }
  return digest.digest('hex');
}

export function createInstalledAppSnapshot(rawPath: unknown, options: {
  projectRoot?: string;
  include?: readonly string[];
} = {}): InstalledAppSnapshot {
  const source = resolveInstalledAppHtmlPath(rawPath);
  const sourceDirectory = fs.realpathSync(path.dirname(source));
  const sourceBytes = readStableRegularFile(source, MAX_HTML_BYTES, {
    missing: 'That HTML artifact was not found.',
    invalid: 'The HTML artifact must be a regular, non-symlink file.',
    tooLarge: 'That HTML artifact exceeds 5 MiB.',
  }).bytes;
  let html: string;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes); } catch {
    throw new InstalledAppError('The HTML artifact must be valid UTF-8.', 'installed_app_html_invalid');
  }
  const title = titleFromHtml(html, source);
  const projectGraph = createHostedProjectGraph({
    source,
    projectRoot: options.projectRoot ?? sourceDirectory,
    include: options.include,
  });
  if (projectGraph.required) {
    const projectHtml = completeDocument(projectGraph.html, title);
    return {
      hash: snapshotDigest(projectHtml, [], projectGraph.files),
      html: projectHtml,
      title,
      externalOrigins: projectGraph.externalOrigins,
      assets: [],
      projectFiles: projectGraph.files,
    };
  }
  const origins = new Set<string>();
  const assetsByPath = new Map<string, { name: string; bytes: Buffer; mime: string }>();
  let totalBytes = sourceBytes.length;
  for (const match of html.matchAll(/https?:\/\/[^\s<>"'`\\)]+/gi)) {
    const origin = externalOrigin(match[0]);
    if (origin) origins.add(origin);
  }

  const capture = (reference: string): string => {
    const origin = externalOrigin(reference);
    if (origin) { origins.add(origin); return reference; }
    const candidate = localReference(reference, sourceDirectory);
    if (!candidate) return reference;
    let canonical: string;
    try { canonical = fs.realpathSync(candidate); } catch { return reference; }
    if (!inside(canonical, sourceDirectory)) {
      throw new InstalledAppError('Local assets must stay inside the HTML artifact folder.', 'installed_app_asset_forbidden', 403);
    }
    const prior = assetsByPath.get(canonical);
    if (prior) return `./assets/${prior.name}`;
    if (assetsByPath.size >= MAX_ASSET_COUNT) throw new InstalledAppError('The app references too many local assets.', 'installed_app_too_large', 413);
    const bytes = readStableRegularFile(candidate, MAX_ASSET_BYTES, {
      missing: 'A referenced local asset is unavailable.',
      invalid: 'A referenced local asset must be a regular, non-symlink file.',
      tooLarge: 'A referenced local asset exceeds 20 MiB.',
    }).bytes;
    totalBytes += bytes.length;
    if (totalBytes > MAX_SNAPSHOT_BYTES) throw new InstalledAppError('The app snapshot exceeds 100 MiB.', 'installed_app_too_large', 413);
    const extension = path.extname(canonical).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
    const name = `${sha256(bytes)}${extension}`;
    const asset = { name, bytes, mime: mimeFor(canonical) };
    assetsByPath.set(canonical, asset);
    return `./assets/${name}`;
  };

  html = html.replace(URL_ATTRIBUTE, (whole, prefix: string, quote: string, reference: string) => `${prefix}${quote}${capture(reference)}${quote}`);
  html = html.replace(CSS_URL, (whole, quote: string, reference: string) => `url(${quote}${capture(reference)}${quote})`);
  html = completeDocument(html, title);
  const assets = [...assetsByPath.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { hash: snapshotDigest(html, assets), html, title, externalOrigins: [...origins].sort(), assets };
}

function safeProjectFilePath(root: string, relativePath: string): string {
  if (!relativePath || relativePath.length > 4096 || relativePath.includes('\\') || /[\0\r\n]/.test(relativePath)
    || path.posix.isAbsolute(relativePath) || path.posix.normalize(relativePath) !== relativePath
    || relativePath === '..' || relativePath.startsWith('../')) {
    throw new InstalledAppError('The hosted project snapshot contains an unsafe path.', 'installed_app_snapshot_invalid', 409);
  }
  const target = path.join(root, ...relativePath.split('/'));
  if (!inside(target, root)) throw new InstalledAppError('The hosted project snapshot escaped its root.', 'installed_app_snapshot_invalid', 409);
  return target;
}

export function persistInstalledAppSnapshot(snapshot: InstalledAppSnapshot): void {
  const directory = installedAppSnapshotDirectory(snapshot.hash);
  if (fs.existsSync(path.join(directory, 'index.html'))) return;
  const parent = path.dirname(directory);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const temporary = `${directory}.tmp-${process.pid}-${crypto.randomUUID()}`;
  fs.mkdirSync(path.join(temporary, 'assets'), { recursive: true, mode: 0o700 });
  if (snapshot.projectFiles?.length) fs.mkdirSync(path.join(temporary, 'project'), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(path.join(temporary, 'index.html'), snapshot.html, { mode: 0o600, flag: 'wx' });
    for (const asset of snapshot.assets) {
      fs.writeFileSync(path.join(temporary, 'assets', asset.name), asset.bytes, { mode: 0o600, flag: 'wx' });
    }
    for (const file of snapshot.projectFiles ?? []) {
      const target = safeProjectFilePath(path.join(temporary, 'project'), file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.bytes, { mode: 0o600, flag: 'wx' });
    }
    fs.writeFileSync(path.join(temporary, 'manifest.json'), `${JSON.stringify({
      version: snapshot.projectFiles?.length ? 2 : 1,
      hash: snapshot.hash,
      title: snapshot.title,
      externalOrigins: snapshot.externalOrigins,
      assets: snapshot.assets.map(({ name, mime, bytes }) => ({ name, mime, size: bytes.length })),
      ...(snapshot.projectFiles?.length ? {
        projectFiles: snapshot.projectFiles.map(({ path: filePath, mime, bytes }) => ({ path: filePath, mime, size: bytes.length })),
      } : {}),
    }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    try { fs.renameSync(temporary, directory); } catch (error) {
      if (!fs.existsSync(directory)) throw error;
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
}

async function replaceAsync(
  source: string,
  pattern: RegExp,
  replacer: (...args: string[]) => Promise<string>,
): Promise<string> {
  const matches = [...source.matchAll(pattern)];
  if (!matches.length) return source;
  let output = '';
  let cursor = 0;
  for (const match of matches) {
    output += source.slice(cursor, match.index);
    output += await replacer(...(match as unknown as string[]));
    cursor = (match.index ?? 0) + match[0].length;
  }
  return output + source.slice(cursor);
}

/**
 * Freeze external script/style/media references before level 3 is granted.
 * Data fetches remain governed by the original origin allowlist, but executable
 * bytes are now part of the content-addressed snapshot.
 */
export async function vendorInstalledAppExternalAssets(
  snapshotHash: string,
  allowedOrigins: readonly string[],
): Promise<InstalledAppSnapshot> {
  const directory = installedAppSnapshotDirectory(snapshotHash);
  let html: string;
  let manifest: { title?: unknown; assets?: unknown; projectFiles?: unknown };
  try {
    html = fs.readFileSync(path.join(directory, 'index.html'), 'utf8');
    manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  } catch {
    throw new InstalledAppError('The installed snapshot is unavailable.', 'installed_app_snapshot_missing', 409);
  }
  const allowed = new Set(allowedOrigins);
  const assets: InstalledAppSnapshot['assets'] = Array.isArray(manifest.assets) ? manifest.assets.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.name !== 'string' || typeof item.mime !== 'string') return [];
    try { return [{ name: item.name, mime: item.mime, bytes: fs.readFileSync(path.join(directory, 'assets', item.name)) }]; }
    catch { return []; }
  }) : [];
  const projectFiles: NonNullable<InstalledAppSnapshot['projectFiles']> = Array.isArray(manifest.projectFiles) ? manifest.projectFiles.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.path !== 'string' || typeof item.mime !== 'string') return [];
    try {
      const target = safeProjectFilePath(path.join(directory, 'project'), item.path);
      return [{ path: item.path, mime: item.mime, bytes: fs.readFileSync(target) }];
    } catch { return []; }
  }) : [];
  const downloaded = new Map<string, string>();
  let total = Buffer.byteLength(html) + assets.reduce((sum, asset) => sum + asset.bytes.length, 0)
    + projectFiles.reduce((sum, file) => sum + file.bytes.length, 0);
  const capture = async (reference: string): Promise<string> => {
    const origin = externalOrigin(reference);
    if (!origin) return reference;
    const url = vendorUrl(reference, allowed);
    const prior = downloaded.get(reference);
    if (prior) return `./assets/${prior}`;
    let response: Response;
    try {
      response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new InstalledAppError(`Could not freeze an external asset from ${origin}.`, 'installed_app_asset_download_failed', 422);
    }
    if (!response.ok) throw new InstalledAppError(`An external asset from ${origin} returned HTTP ${response.status}.`, 'installed_app_asset_download_failed', 422);
    const bytes = await readBoundedResponse(response, MAX_ASSET_BYTES);
    total += bytes.length;
    if (total > MAX_SNAPSHOT_BYTES || assets.length >= MAX_ASSET_COUNT) throw new InstalledAppError('The vendored app snapshot is too large.', 'installed_app_too_large', 413);
    const pathname = url.pathname;
    const extension = path.extname(pathname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
    const name = `${sha256(bytes)}${extension}`;
    const mime = response.headers.get('content-type')?.split(';')[0] || mimeFor(pathname);
    downloaded.set(reference, name);
    if (!assets.some((asset) => asset.name === name)) assets.push({ name, bytes, mime });
    return `./assets/${name}`;
  };
  html = await replaceAsync(html, new RegExp(URL_ATTRIBUTE.source, URL_ATTRIBUTE.flags), async (whole, prefix, quote, reference) => `${prefix}${quote}${await capture(reference)}${quote}`);
  html = await replaceAsync(html, new RegExp(CSS_URL.source, CSS_URL.flags), async (_whole, quote, reference) => `url(${quote}${await capture(reference)}${quote})`);
  const orderedAssets = assets.sort((a, b) => a.name.localeCompare(b.name));
  return {
    hash: snapshotDigest(html, orderedAssets, projectFiles),
    html,
    title: normalizeSnapshotTitle(manifest.title),
    externalOrigins: [...allowed].sort(),
    assets: orderedAssets,
    ...(projectFiles.length ? { projectFiles } : {}),
  };
}

function normalizeSnapshotTitle(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : 'Untitled app';
}
