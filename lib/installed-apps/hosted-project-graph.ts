import fs from 'node:fs';
import path from 'node:path';
import { InstalledAppError } from './errors';

const MAX_PROJECT_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PROJECT_BYTES = 100 * 1024 * 1024;
const MAX_PROJECT_FILES = 2_048;
const URL_ATTRIBUTE = /(\b(?:src|href|poster)\s*=\s*)(["'])([^"']+)\2/gi;
const CSS_URL = /url\(\s*(["']?)([^)'"\s]+)\1\s*\)/gi;
const CSS_IMPORT = /(@import\s*)(["'])([^"']+)\2/gi;
const JS_IMPORT = /(\b(?:import|export)\s+(?:[^"'`;]*?\s+from\s*)?|\bimport\s*\(\s*)(["'])([^"']+)\2/gi;
const JS_WORKER = /(\b(?:new\s+)?(?:Worker|SharedWorker)\s*\(\s*)(["'])([^"']+)\2/gi;
const JS_SERVICE_WORKER = /(\bnavigator\s*\.\s*serviceWorker\s*\.\s*register\s*\(\s*)(["'])([^"']+)\2/gi;
const JS_URL = /(\bnew\s+URL\s*\(\s*)(["'])([^"']+)\2/gi;
const INLINE_SCRIPT = /(<script\b(?![^>]*\bsrc\s*=)[^>]*>)([\s\S]*?)(<\/script\s*>)/gi;

export interface HostedProjectFile {
  path: string;
  bytes: Buffer;
  mime: string;
}

export interface HostedProjectGraph {
  required: boolean;
  html: string;
  files: HostedProjectFile[];
  externalOrigins: string[];
}

interface GraphNode {
  canonical: string;
  relativePath: string;
  bytes: Buffer;
  mime: string;
  depth: number;
}

interface ResolvedReference {
  canonical: string;
  relativePath: string;
  rewritten: string;
  rootRelative: boolean;
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function identity(stat: fs.Stats): string {
  return `${stat.dev}:${stat.ino}`;
}

function mimeFor(file: string): string {
  switch (path.extname(file).toLowerCase()) {
    case '.html': case '.htm': return 'text/html; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.js': case '.mjs': case '.cjs': return 'text/javascript; charset=utf-8';
    case '.json': case '.map': return 'application/json; charset=utf-8';
    case '.txt': return 'text/plain; charset=utf-8';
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

function textKind(file: string): 'html' | 'css' | 'js' | 'other' {
  switch (path.extname(file).toLowerCase()) {
    case '.html': case '.htm': return 'html';
    case '.css': return 'css';
    case '.js': case '.mjs': case '.cjs': return 'js';
    default: return 'other';
  }
}

function externalOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch { return null; }
}

function readStableProjectFile(file: string, projectRoot: string): { canonical: string; bytes: Buffer } {
  const lexical = path.resolve(file);
  if (!inside(lexical, projectRoot)) {
    throw new InstalledAppError('Hosted project files must stay inside the detected project root.', 'installed_app_asset_forbidden', 403);
  }
  const relative = path.relative(projectRoot, lexical);
  let current = projectRoot;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let item: fs.Stats;
    try { item = fs.lstatSync(current); } catch {
      throw new InstalledAppError('A referenced hosted project file is unavailable.', 'installed_app_not_found', 404);
    }
    if (item.isSymbolicLink()) {
      throw new InstalledAppError('Hosted project dependencies cannot use symlinks.', 'installed_app_asset_forbidden', 403);
    }
  }
  let canonical: string;
  let initial: fs.Stats;
  try { canonical = fs.realpathSync(lexical); initial = fs.lstatSync(lexical); } catch {
    throw new InstalledAppError('A referenced hosted project file is unavailable.', 'installed_app_not_found', 404);
  }
  if (!inside(canonical, projectRoot) || !initial.isFile() || initial.isSymbolicLink()) {
    throw new InstalledAppError('Hosted project dependencies must be regular files inside the project.', 'installed_app_asset_forbidden', 403);
  }
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd: number;
  try { fd = fs.openSync(lexical, flags); } catch {
    throw new InstalledAppError('A hosted project dependency could not be opened safely.', 'installed_app_asset_forbidden', 403);
  }
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile()) throw new InstalledAppError('Hosted project dependencies must be regular files.', 'installed_app_asset_forbidden', 403);
    if (before.size > MAX_PROJECT_FILE_BYTES) throw new InstalledAppError('A hosted project file exceeds 20 MiB.', 'installed_app_too_large', 413);
    const canonicalStat = fs.statSync(canonical);
    if (identity(before) !== identity(canonicalStat) || fs.realpathSync(lexical) !== canonical) {
      throw new InstalledAppError('A hosted project file changed while opening.', 'installed_app_path_changed', 409);
    }
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    const finalStat = fs.statSync(canonical);
    if (identity(before) !== identity(after) || identity(after) !== identity(finalStat)
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || fs.realpathSync(lexical) !== canonical) {
      throw new InstalledAppError('A hosted project file changed while reading.', 'installed_app_path_changed', 409);
    }
    return { canonical, bytes };
  } finally { fs.closeSync(fd); }
}

function urlSuffix(raw: string): { pathname: string; suffix: string } {
  const marker = raw.search(/[?#]/);
  return marker < 0 ? { pathname: raw, suffix: '' } : { pathname: raw.slice(0, marker), suffix: raw.slice(marker) };
}

function encodedProjectPath(relativePath: string): string {
  return relativePath.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

function ignoredReference(raw: string): boolean {
  return !raw || raw.startsWith('#') || /^(?:data|blob|javascript|mailto|tel):/i.test(raw) || !!externalOrigin(raw);
}

function resolveReference(raw: string, baseDirectory: string, projectRoot: string): ResolvedReference | null {
  if (ignoredReference(raw)) return null;
  const split = urlSuffix(raw);
  let supplied = split.pathname;
  try { supplied = decodeURIComponent(supplied); } catch { return null; }
  if (!supplied || supplied.startsWith('//')) return null;
  let candidate: string;
  let rootRelative = false;
  if (supplied.startsWith('file://')) {
    try { candidate = new URL(supplied).pathname; } catch { return null; }
  } else if (supplied.startsWith('/')) {
    rootRelative = true;
    candidate = path.join(projectRoot, supplied.replace(/^\/+/, ''));
  } else {
    candidate = path.resolve(baseDirectory, supplied);
  }
  let read: { canonical: string; bytes: Buffer };
  try { read = readStableProjectFile(candidate, projectRoot); }
  catch (error) {
    if (error instanceof InstalledAppError && error.code === 'installed_app_not_found') return null;
    throw error;
  }
  const relativePath = path.relative(projectRoot, read.canonical).split(path.sep).join('/');
  if (!relativePath || relativePath === '..' || relativePath.startsWith('../')) {
    throw new InstalledAppError('A hosted project dependency escaped its project root.', 'installed_app_asset_forbidden', 403);
  }
  return {
    canonical: read.canonical,
    relativePath,
    rewritten: `/project/${encodedProjectPath(relativePath)}${split.suffix}`,
    rootRelative,
  };
}

function referenceValues(source: string, kind: 'html' | 'css' | 'js' | 'other'): Array<{ raw: string; inline: boolean }> {
  const values: Array<{ raw: string; inline: boolean }> = [];
  const collect = (pattern: RegExp, index: number, inline: boolean) => {
    for (const match of source.matchAll(new RegExp(pattern.source, pattern.flags))) values.push({ raw: match[index] || '', inline });
  };
  if (kind === 'html') {
    collect(URL_ATTRIBUTE, 3, false);
    collect(CSS_URL, 2, false);
    for (const script of source.matchAll(new RegExp(INLINE_SCRIPT.source, INLINE_SCRIPT.flags))) {
      const body = script[2] || '';
      collectJs(body, (raw) => values.push({ raw, inline: true }));
    }
  } else if (kind === 'css') {
    collect(CSS_URL, 2, false);
    collect(CSS_IMPORT, 3, false);
  } else if (kind === 'js') collectJs(source, (raw) => values.push({ raw, inline: false }));
  return values;
}

function collectJs(source: string, push: (raw: string) => void): void {
  for (const pattern of [JS_IMPORT, JS_WORKER, JS_SERVICE_WORKER, JS_URL]) {
    for (const match of source.matchAll(new RegExp(pattern.source, pattern.flags))) push(match[3] || '');
  }
}

function rewritePattern(source: string, pattern: RegExp, rawIndex: number, rewrite: (raw: string) => string): string {
  return source.replace(new RegExp(pattern.source, pattern.flags), (...args: unknown[]) => {
    const whole = String(args[0] ?? '');
    const raw = String(args[rawIndex] ?? '');
    const replacement = rewrite(raw);
    return replacement === raw ? whole : whole.replace(raw, replacement);
  });
}

function rewriteJs(source: string, rewrite: (raw: string) => string): string {
  let result = source;
  for (const pattern of [JS_IMPORT, JS_WORKER, JS_SERVICE_WORKER, JS_URL]) result = rewritePattern(result, pattern, 3, rewrite);
  return result;
}

function rewriteText(source: string, kind: 'html' | 'css' | 'js' | 'other', rewrite: (raw: string) => string): string {
  if (kind === 'html') {
    let result = rewritePattern(source, URL_ATTRIBUTE, 3, rewrite);
    result = rewritePattern(result, CSS_URL, 2, rewrite);
    return result.replace(new RegExp(INLINE_SCRIPT.source, INLINE_SCRIPT.flags), (_whole, open: string, body: string, close: string) => `${open}${rewriteJs(body, rewrite)}${close}`);
  }
  if (kind === 'css') {
    let result = rewritePattern(source, CSS_IMPORT, 3, rewrite);
    result = rewritePattern(result, CSS_URL, 2, rewrite);
    return result;
  }
  return kind === 'js' ? rewriteJs(source, rewrite) : source;
}

function decodeText(bytes: Buffer): string | null {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
}

/** Build a bounded dependency graph while preserving project-relative layout. */
export function createHostedProjectGraph(input: {
  source: string;
  projectRoot: string;
  include?: readonly string[];
}): HostedProjectGraph {
  let projectRoot: string;
  try { projectRoot = fs.realpathSync(path.resolve(input.projectRoot)); }
  catch { throw new InstalledAppError('The hosted Mini App project root is unavailable.', 'installed_app_session_directory_missing', 409); }
  const sourceRead = readStableProjectFile(input.source, projectRoot);
  const sourceDirectory = path.dirname(sourceRead.canonical);
  const entryRelative = path.relative(projectRoot, sourceRead.canonical).split(path.sep).join('/');
  const nodes = new Map<string, GraphNode>();
  const queue: GraphNode[] = [];
  const origins = new Set<string>();
  let totalBytes = 0;
  let required = !!input.include?.length;

  const add = (canonical: string, bytes: Buffer, depth: number) => {
    if (nodes.has(canonical)) return;
    if (nodes.size >= MAX_PROJECT_FILES) throw new InstalledAppError('The hosted project references too many files.', 'installed_app_too_large', 413);
    totalBytes += bytes.length;
    if (totalBytes > MAX_PROJECT_BYTES) throw new InstalledAppError('The hosted project snapshot exceeds 100 MiB.', 'installed_app_too_large', 413);
    const relativePath = path.relative(projectRoot, canonical).split(path.sep).join('/');
    const node = { canonical, relativePath, bytes, mime: mimeFor(canonical), depth };
    nodes.set(canonical, node);
    queue.push(node);
  };
  add(sourceRead.canonical, sourceRead.bytes, 0);

  for (const include of input.include ?? []) {
    const candidate = path.resolve(projectRoot, ...include.split('/'));
    const read = readStableProjectFile(candidate, projectRoot);
    add(read.canonical, read.bytes, 1);
  }

  while (queue.length) {
    const node = queue.shift()!;
    const kind = textKind(node.canonical);
    const text = decodeText(node.bytes);
    if (!text || kind === 'other') continue;
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`\\)]+/gi)) {
      const origin = externalOrigin(match[0]);
      if (origin) origins.add(origin);
    }
    for (const reference of referenceValues(text, kind)) {
      const origin = externalOrigin(reference.raw);
      if (origin) { origins.add(origin); continue; }
      const resolved = resolveReference(reference.raw, path.dirname(node.canonical), projectRoot);
      if (!resolved) continue;
      const read = readStableProjectFile(resolved.canonical, projectRoot);
      add(read.canonical, read.bytes, node.depth + 1);
      if (node.depth > 0 || reference.inline || resolved.rootRelative
        || !inside(read.canonical, sourceDirectory) || /\.html?$/i.test(read.canonical)) required = true;
    }
  }

  const files = [...nodes.values()].map((node) => {
    const kind = textKind(node.canonical);
    const text = decodeText(node.bytes);
    if (!text || kind === 'other') return { path: node.relativePath, bytes: node.bytes, mime: node.mime };
    const rewritten = rewriteText(text, kind, (raw) => {
      const origin = externalOrigin(raw);
      if (origin) { origins.add(origin); return raw; }
      return resolveReference(raw, path.dirname(node.canonical), projectRoot)?.rewritten ?? raw;
    });
    return { path: node.relativePath, bytes: Buffer.from(rewritten), mime: node.mime };
  }).sort((left, right) => left.path.localeCompare(right.path));
  const entry = files.find((file) => file.path === entryRelative);
  if (!entry) throw new InstalledAppError('The hosted project entry is unavailable.', 'installed_app_snapshot_missing', 409);
  return {
    required,
    html: new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes),
    files,
    externalOrigins: [...origins].sort(),
  };
}
