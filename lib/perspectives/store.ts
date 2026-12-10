import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { PERSPECTIVES_DIR } from '@/lib/paths';
import {
  PERSPECTIVE_ID_RE,
  normalizePerspectiveCategories,
  normalizePerspectiveIdentityName,
  PerspectiveManifest,
  PerspectiveSource,
  PerspectiveSummary,
} from './types';

const MAX_PERSPECTIVES = 100;
const MAX_MARKDOWN_BYTES = 32 * 1024;
const MAX_TRANSCRIPT_BYTES = 128 * 1024;
const MAX_AVATAR_BYTES = 1024 * 1024;
const MAX_REVISION_BYTES = 512 * 1024;
const DEFAULT_PERSPECTIVES_DIR = path.join(process.cwd(), 'public', 'default-perspectives');
const DEFAULT_PERSPECTIVES_FILE = path.join(DEFAULT_PERSPECTIVES_DIR, 'profiles.json');
const AVATAR_OVERRIDES_DIR = path.join(PERSPECTIVES_DIR, '.avatars');

type BuiltInPerspective = {
  manifest: PerspectiveManifest;
  markdown: string;
};

let builtInCache: BuiltInPerspective[] | null = null;

function boundedText(value: unknown, maximum: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maximum) : '';
}

function avatarOverrideDir(id: string, create = false): string | null {
  if (!PERSPECTIVE_ID_RE.test(id)) return null;
  try {
    const root = fs.lstatSync(AVATAR_OVERRIDES_DIR);
    if (!root.isDirectory() || root.isSymbolicLink()) return null;
  } catch {
    if (!create) return null;
    fs.mkdirSync(AVATAR_OVERRIDES_DIR, { recursive: true, mode: 0o700 });
  }
  const dir = path.join(AVATAR_OVERRIDES_DIR, id);
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && !stat.isSymbolicLink() ? dir : null;
  } catch {
    if (!create) return null;
    fs.mkdirSync(dir, { mode: 0o700 });
    return dir;
  }
}

function readAvatarOverride(id: string): { file: string; version: number } | null {
  const dir = avatarOverrideDir(id);
  if (!dir) return null;
  const raw = readRegular(path.join(dir, 'metadata.json'), 4 * 1024);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const file = boundedText(value.file, 40);
    const version = Number(value.version);
    return /^avatar\.(?:jpg|png|webp)$/.test(file) && Number.isInteger(version) && version > 0 ? { file, version } : null;
  } catch {
    return null;
  }
}

function withAvatarOverride(manifest: PerspectiveManifest): PerspectiveManifest {
  const override = readAvatarOverride(manifest.id);
  return override ? { ...manifest, avatarFile: override.file, avatarVersion: override.version } : manifest;
}

function normalizeManifest(value: unknown): PerspectiveManifest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.schemaVersion !== 1 || typeof row.id !== 'string' || !PERSPECTIVE_ID_RE.test(row.id)) return null;
  const principles = Array.isArray(row.principles) ? row.principles.slice(0, 20).flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const principle = item as Record<string, unknown>;
    const title = boundedText(principle.title, 120);
    const description = boundedText(principle.description, 1_200);
    if (!title || !description) return [];
    return [{
      title,
      description,
      evidenceSourceIds: Array.isArray(principle.evidenceSourceIds)
        ? principle.evidenceSourceIds.filter((id): id is string => typeof id === 'string').slice(0, 20)
        : [],
    }];
  }) : [];
  const calibrationRow = row.calibration && typeof row.calibration === 'object' && !Array.isArray(row.calibration)
    ? row.calibration as Record<string, unknown>
    : {};
  const name = normalizePerspectiveIdentityName(row.name);
  const summary = boundedText(row.summary, 500);
  const revision = Number(row.revision);
  const avatarFile = boundedText(row.avatarFile, 40);
  const avatarVersion = Number(row.avatarVersion);
  if (!name || !summary || !Number.isInteger(revision) || revision < 1) return null;
  return {
    schemaVersion: 1,
    id: row.id,
    name,
    summary,
    revision,
    createdAt: boundedText(row.createdAt, 40) || new Date(0).toISOString(),
    updatedAt: boundedText(row.updatedAt, 40) || new Date(0).toISOString(),
    sourceCount: Math.max(0, Math.min(100, Number(row.sourceCount) || 0)),
    categories: normalizePerspectiveCategories(row.categories),
    domains: Array.isArray(row.domains) ? row.domains.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).slice(0, 20) : [],
    principles,
    calibration: {
      question: boundedText(calibrationRow.question, 1_000),
      expectedAnswerPoints: Array.isArray(calibrationRow.expectedAnswerPoints)
        ? calibrationRow.expectedAnswerPoints.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).slice(0, 10)
        : [],
    },
    ...(row.builtIn === true ? { builtIn: true } : {}),
    ...(row.sourcesEdited === true ? { sourcesEdited: true } : {}),
    ...(/^avatar\.(?:jpg|png|webp)$/.test(avatarFile) ? { avatarFile } : {}),
    ...(Number.isInteger(avatarVersion) && avatarVersion > 0 ? { avatarVersion } : {}),
  };
}

function builtInPerspectives(): BuiltInPerspective[] {
  if (builtInCache) return builtInCache;
  const raw = readRegular(DEFAULT_PERSPECTIVES_FILE, 2 * 1024 * 1024);
  if (!raw) return [];
  try {
    const registry = JSON.parse(raw) as { schemaVersion?: unknown; perspectives?: unknown };
    if (registry.schemaVersion !== 1 || !Array.isArray(registry.perspectives)) return [];
    builtInCache = registry.perspectives.slice(0, MAX_PERSPECTIVES).flatMap((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const entry = value as Record<string, unknown>;
      const manifest = normalizeManifest(entry.manifest);
      const markdown = boundedText(entry.markdown, MAX_MARKDOWN_BYTES);
      return manifest?.builtIn && markdown ? [{ manifest, markdown }] : [];
    });
    return builtInCache;
  } catch {
    return [];
  }
}

export function isBuiltInPerspective(id: string): boolean {
  return builtInPerspectives().some((entry) => entry.manifest.id === id);
}

function perspectiveDir(id: string): string {
  if (!PERSPECTIVE_ID_RE.test(id)) throw new Error('Invalid Brain id.');
  const dir = path.join(PERSPECTIVES_DIR, id);
  for (const candidate of [PERSPECTIVES_DIR, dir]) {
    try {
      const stat = fs.lstatSync(candidate);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Brain state directory is invalid.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return dir;
}

function readRegular(file: string, maximum: number): string | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function boundedUtf8(value: string, maximum: number): string {
  // Streaming decode omits an incomplete final code point after byte truncation.
  return new TextDecoder().decode(Buffer.from(value).subarray(0, maximum), { stream: true });
}

function writeAtomic(file: string, value: string | Uint8Array): void {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, value); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  } finally { try { fs.unlinkSync(temporary); } catch { /* renamed or failed before creation */ } }
}

function storeError(message: string, status = 400): Error { return Object.assign(new Error(message), { status }); }
function ensureDirectory(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw storeError('Brain state directory is invalid.', 500);
}

/** Same immutable PID/UUID claim protocol as Brain history, scoped to a library ID. */
function withPerspectiveWriteLock<T>(id: string, run: () => T): T {
  perspectiveDir(id);
  ensureDirectory(PERSPECTIVES_DIR);
  const locks = path.join(PERSPECTIVES_DIR, '.locks');
  ensureDirectory(locks);
  const claims = path.join(locks, id);
  ensureDirectory(claims);
  const ownName = `${process.pid}-${randomUUID()}`, ownPath = path.join(claims, ownName);
  fs.mkdirSync(ownPath, { mode: 0o700 });
  try {
    for (const claim of fs.readdirSync(claims)) {
      if (claim === ownName) continue;
      const match = /^([1-9]\d*)-[a-f0-9-]{36}$/.exec(claim);
      if (!match || fs.lstatSync(path.join(claims, claim)).isSymbolicLink()) throw storeError('Brain write lock is invalid.', 500);
      try { process.kill(Number(match[1]), 0); throw storeError('Brain is being changed. Read its state and retry.', 409); }
      catch (probe) { if ((probe as NodeJS.ErrnoException).code !== 'ESRCH') throw probe; }
      try { fs.rmdirSync(path.join(claims, claim)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return run();
  } finally { fs.rmdirSync(ownPath); }
}

function slug(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'perspective';
}

export function listPerspectives(): PerspectiveSummary[] {
  let local: PerspectiveSummary[] = [];
  try {
    const root = fs.lstatSync(PERSPECTIVES_DIR);
    if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Brain state root is unavailable.');
    local = fs.readdirSync(PERSPECTIVES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && PERSPECTIVE_ID_RE.test(entry.name))
      .slice(0, MAX_PERSPECTIVES)
      .flatMap((entry) => {
        const raw = readRegular(path.join(PERSPECTIVES_DIR, entry.name, 'manifest.json'), 64 * 1024);
        if (!raw) return [];
        try {
          const manifest = normalizeManifest(JSON.parse(raw));
          return manifest && manifest.id === entry.name ? [manifest] : [];
        } catch {
          return [];
        }
      })
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  } catch {
    local = [];
  }
  const bundled = builtInPerspectives().map((entry) => withAvatarOverride(entry.manifest)).sort((left, right) => left.name.localeCompare(right.name));
  return [...local, ...bundled];
}

export function readPerspective(id: string, revision?: number): { manifest: PerspectiveManifest; markdown: string; sources: PerspectiveSource[] } | null {
  if (!PERSPECTIVE_ID_RE.test(id)) throw new Error('Invalid Brain id.');
  const builtIn = builtInPerspectives().find(entry => entry.manifest.id === id);
  if (builtIn) return revision !== undefined && revision !== builtIn.manifest.revision ? null : { manifest: withAvatarOverride(builtIn.manifest), markdown: builtIn.markdown, sources: [] };
  const dir = perspectiveDir(id);
  const manifestRaw = readRegular(path.join(dir, 'manifest.json'), 64 * 1024);
  if (!manifestRaw) return null;
  try {
    const pointer = normalizeManifest(JSON.parse(manifestRaw));
    const wanted = revision ?? pointer?.revision;
    if (!pointer || pointer.id !== id || !Number.isSafeInteger(wanted) || Number(wanted) < 1 || Number(wanted) > pointer.revision) return null;
    const archiveDir = path.join(dir, 'revisions');
    let archived: string | null = null;
    try {
      const stat = fs.lstatSync(archiveDir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
      const file = path.join(archiveDir, `${wanted}.json`);
      try { fs.lstatSync(file); archived = readRegular(file, MAX_REVISION_BYTES); if (!archived) return null; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
    const snapshot = archived ? JSON.parse(archived) : null;
    if (!snapshot && wanted !== pointer.revision) return null;
    const avatar = pointer.avatarFile ? { avatarFile: pointer.avatarFile, avatarVersion: pointer.avatarVersion } : {};
    const manifest = snapshot ? normalizeManifest({ ...snapshot.manifest, ...avatar }) : pointer;
    const markdown = snapshot ? snapshot.markdown : readRegular(path.join(dir, 'perspective.md'), MAX_MARKDOWN_BYTES);
    if (!manifest || manifest.id !== id || manifest.revision !== wanted || typeof markdown !== 'string' || !markdown.trim() || Buffer.byteLength(markdown) > MAX_MARKDOWN_BYTES) return null;
    let sources: unknown;
    if (snapshot && Object.hasOwn(snapshot, 'sources')) sources = snapshot.sources;
    else {
      const frozen = path.join(dir, 'legacy-sources.json');
      try {
        fs.lstatSync(frozen);
        const raw = readRegular(frozen, 128 * 1024);
        if (!raw) return null;
        const value = JSON.parse(raw);
        if (value.schemaVersion !== 1) return null;
        sources = value.sources;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
        const raw = readRegular(path.join(dir, 'sources.json'), 128 * 1024);
        if (!raw) return null;
        sources = JSON.parse(raw);
      }
    }
    if (!Array.isArray(sources) || sources.length > 100) return null;
    return { manifest, markdown, sources: sources as PerspectiveSource[] };
  } catch { return null; }
}

function avatarExtension(bytes: Uint8Array, mimeType: string): 'jpg' | 'png' | 'webp' | null {
  if (bytes.length === 0 || bytes.length > MAX_AVATAR_BYTES) return null;
  if (mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (mimeType === 'image/png' && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (mimeType === 'image/webp' && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF'
    && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function readAvatarFile(file: string, extension: 'jpg' | 'png' | 'webp', builtIn: boolean) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0 || stat.size > MAX_AVATAR_BYTES) return null;
    const bytes = new Uint8Array(fs.readFileSync(file));
    const mimeType = extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg';
    return avatarExtension(bytes, mimeType) ? { bytes, mimeType, builtIn } : null;
  } catch {
    return null;
  }
}

export function readPerspectiveAvatar(id: string): { bytes: Uint8Array; mimeType: string; builtIn: boolean } | null {
  const perspective = readPerspective(id);
  if (!perspective?.manifest.avatarFile) return null;
  const override = perspective.manifest.builtIn ? readAvatarOverride(id) : null;
  const extension = (override?.file || perspective.manifest.avatarFile).split('.').at(-1) as 'jpg' | 'png' | 'webp';
  const file = override
    ? path.join(AVATAR_OVERRIDES_DIR, id, override.file)
    : perspective.manifest.builtIn
      ? path.join(DEFAULT_PERSPECTIVES_DIR, 'avatars', `${id.slice('brain-'.length)}.${extension}`)
      : path.join(perspectiveDir(id), perspective.manifest.avatarFile);
  return readAvatarFile(file, extension, !!perspective.manifest.builtIn);
}

export function savePerspectiveAvatar(id: string, avatar: { bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }): PerspectiveManifest | null {
  return withPerspectiveWriteLock(id, () => {
    const perspective = readPerspective(id);
    if (!perspective) return null;
    const extension = avatarExtension(avatar.bytes, avatar.mimeType);
    if (!extension) return null;
    const builtIn = !!perspective.manifest.builtIn;
    const previousOverride = builtIn ? readAvatarOverride(id) : null;
    const dir = builtIn ? avatarOverrideDir(id, true) : perspectiveDir(id);
    if (!dir) return null;
    const avatarFile = `avatar.${extension}`;
    const target = path.join(dir, avatarFile);
    const previous = readAvatarFile(target, extension, builtIn);
    const avatarVersion = (previousOverride?.version || perspective.manifest.avatarVersion || 0) + 1;
    const manifest = { ...perspective.manifest, avatarFile, avatarVersion, updatedAt: new Date().toISOString() };
    writeAtomic(target, avatar.bytes);
    try {
      if (builtIn) writeAtomic(path.join(dir, 'metadata.json'), JSON.stringify({ schemaVersion: 1, file: avatarFile, version: avatarVersion }, null, 2));
      else writeAtomic(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    } catch (error) {
      try { if (previous) writeAtomic(target, previous.bytes); else fs.unlinkSync(target); } catch { /* old pointer remains authoritative */ }
      throw error;
    }
    for (const candidate of ['avatar.jpg', 'avatar.png', 'avatar.webp']) {
      if (candidate !== avatarFile) try { fs.unlinkSync(path.join(dir, candidate)); } catch { /* optional stale presentation bytes */ }
    }
    return manifest;
  });
}

export function savePerspective(input: {
  name: string;
  summary: string;
  categories: PerspectiveManifest['categories'];
  domains: string[];
  principles: PerspectiveManifest['principles'];
  calibration: PerspectiveManifest['calibration'];
  markdown: string;
  sources: Array<Omit<PerspectiveSource, 'transcriptFile' | 'chars'> & { transcript: string }>;
  avatar?: { bytes: Uint8Array; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' };
  sourcesEdited?: boolean;
  /** Clones copy already-normalized file text verbatim. Creation keeps its existing trim behavior. */
  preserveFileWhitespace?: boolean;
}): PerspectiveManifest {
  const name = normalizePerspectiveIdentityName(input.name);
  if (!name) throw new Error('Perspective name is invalid.');
  const id = `${slug(name)}-${randomUUID().slice(0, 8)}`;
  const dir = perspectiveDir(id);
  const transcriptsDir = path.join(dir, 'transcripts');
  fs.mkdirSync(transcriptsDir, { recursive: true, mode: 0o700 });
  const sources: PerspectiveSource[] = input.sources.slice(0, 100).map((source, index) => {
    const fileName = `${String(index + 1).padStart(2, '0')}-${slug(source.id).slice(0, 32)}.txt`;
    const transcript = boundedUtf8(input.preserveFileWhitespace ? source.transcript : source.transcript.trim(), MAX_TRANSCRIPT_BYTES);
    writeAtomic(path.join(transcriptsDir, fileName), transcript);
    return { id: source.id, kind: source.kind, title: source.title.slice(0, 300), ...(source.url ? { url: source.url } : {}), transcriptFile: `transcripts/${fileName}`, chars: transcript.length };
  });
  const now = new Date().toISOString();
  const avatarExtensionValue = input.avatar ? avatarExtension(input.avatar.bytes, input.avatar.mimeType) : null;
  const avatarFile = avatarExtensionValue ? `avatar.${avatarExtensionValue}` : null;
  if (avatarFile && input.avatar) writeAtomic(path.join(dir, avatarFile), input.avatar.bytes);
  const manifest: PerspectiveManifest = {
    schemaVersion: 1,
    id,
    name,
    summary: input.summary.trim().slice(0, 500),
    revision: 1,
    createdAt: now,
    updatedAt: now,
    sourceCount: sources.length,
    ...(input.sourcesEdited ? { sourcesEdited: true } : {}),
    categories: normalizePerspectiveCategories(input.categories),
    domains: input.domains.map((item) => item.trim()).filter(Boolean).slice(0, 20),
    principles: input.principles.slice(0, 20),
    calibration: input.calibration,
    ...(avatarFile ? { avatarFile, avatarVersion: 1 } : {}),
  };
  writeAtomic(path.join(dir, 'perspective.md'), boundedUtf8(input.preserveFileWhitespace ? input.markdown : input.markdown.trim(), MAX_MARKDOWN_BYTES));
  writeAtomic(path.join(dir, 'sources.json'), JSON.stringify(sources, null, 2));
  writeAtomic(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function deletePerspective(id: string): boolean {
  if (isBuiltInPerspective(id)) return false;
  return withPerspectiveWriteLock(id, () => {
    const dir = perspectiveDir(id);
    try {
      const stat = fs.lstatSync(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
      fs.rmSync(dir, { recursive: true, force: true });
      return true;
    } catch { return false; }
  });
}

/** Resolve only bounded, regular source files belonging to this Brain. Never return paths. */
export function readPerspectiveSourceTranscripts(id: string, revision?: number) {
  const stored = readPerspective(id, revision);
  if (!stored) throw storeError('Brain not found.', 404);
  if (stored.manifest.builtIn) return [];
  return readSourceSet(id, stored.sources);
}

function readSourceSet(id: string, sources: PerspectiveSource[]) {
  const root = fs.realpathSync(perspectiveDir(id));
  let total = 0;
  return sources.map(source => {
    if (!source || typeof source.id !== 'string' || !source.id || source.id.length > 200 || !['manual', 'youtube'].includes(source.kind)
      || typeof source.title !== 'string' || source.title.length > 300 || !/^transcripts\/[a-zA-Z0-9-]+\.txt$/.test(source.transcriptFile)) throw storeError('Invalid Brain source.');
    const file = path.join(root, source.transcriptFile);
    const resolved = fs.realpathSync(file);
    if (!resolved.startsWith(root + path.sep) || resolved !== file) throw storeError('Invalid Brain source.');
    const transcript = readRegular(file, MAX_TRANSCRIPT_BYTES);
    if (transcript === null || (total += Buffer.byteLength(transcript)) > 2 * 1024 * 1024) throw storeError('Brain sources exceed the read budget.', 413);
    return { id: source.id, kind: source.kind, title: source.title, ...(source.url ? { url: source.url } : {}), transcript };
  });
}

function freezeLegacySources(id: string, stored: NonNullable<ReturnType<typeof readPerspective>>): PerspectiveSource[] {
  const dir = perspectiveDir(id);
  const frozenFile = path.join(dir, 'legacy-sources.json');
  const archive = readRegular(path.join(dir, 'revisions', `${stored.manifest.revision}.json`), MAX_REVISION_BYTES);
  if (archive && Object.hasOwn(JSON.parse(archive), 'sources')) return stored.sources;
  if (fs.existsSync(frozenFile)) {
    const raw = readRegular(frozenFile, 128 * 1024);
    if (!raw) throw storeError('Legacy Brain sources are unavailable.', 500);
    const value = JSON.parse(raw);
    if (value.schemaVersion !== 1 || !Array.isArray(value.sources)) throw storeError('Legacy Brain sources are invalid.', 500);
    return value.sources as PerspectiveSource[];
  }
  const sourceData = readSourceSet(id, stored.sources);
  const created: string[] = [];
  try {
    const sources = stored.sources.map((source, index) => {
      const transcriptFile = `transcripts/frozen-${randomUUID()}-${index}.txt`;
      const file = path.join(dir, transcriptFile);
      writeAtomic(file, sourceData[index].transcript); created.push(file);
      return { ...source, transcriptFile, chars: sourceData[index].transcript.length };
    });
    const raw = JSON.stringify({ schemaVersion: 1, sources });
    if (Buffer.byteLength(raw) > 128 * 1024) throw storeError('Brain source metadata exceeds the read budget.', 413);
    writeAtomic(frozenFile, raw);
    return sources;
  } catch (error) { for (const file of created) try { fs.unlinkSync(file); } catch {} throw error; }
}

function assertWriteActive(isActive?: () => boolean): void {
  if (isActive && !isActive()) throw storeError('The authorizing turn ended.', 403);
}

function publishRevision(id: string, stored: NonNullable<ReturnType<typeof readPerspective>>, manifest: PerspectiveManifest, markdown: string, sources: PerspectiveSource[], isActive?: () => boolean): PerspectiveManifest {
  assertWriteActive(isActive);
  const dir = perspectiveDir(id), archives = path.join(dir, 'revisions');
  ensureDirectory(archives);
  const previousMarkdown = readRegular(path.join(dir, 'perspective.md'), MAX_MARKDOWN_BYTES);
  const previousSources = readRegular(path.join(dir, 'sources.json'), 128 * 1024);
  const sourceJSON = JSON.stringify(sources, null, 2);
  if (Buffer.byteLength(sourceJSON) > 128 * 1024) throw storeError('Brain source metadata exceeds the read budget.', 413);
  const oldSources = freezeLegacySources(id, stored);
  const oldSnapshot = JSON.stringify({ schemaVersion: 2, manifest: stored.manifest, markdown: stored.markdown, sources: oldSources });
  const snapshot = JSON.stringify({ schemaVersion: 2, manifest, markdown, sources });
  if (Buffer.byteLength(oldSnapshot) > MAX_REVISION_BYTES || Buffer.byteLength(snapshot) > MAX_REVISION_BYTES) throw storeError('Brain revision exceeds the read budget.', 413);
  const nextFile = path.join(archives, `${manifest.revision}.json`);
  writeAtomic(path.join(archives, `${stored.manifest.revision}.json`), oldSnapshot);
  let published = false;
  try {
    writeAtomic(nextFile, snapshot);
    assertWriteActive(isActive);
    writeAtomic(path.join(dir, 'perspective.md'), markdown);
    writeAtomic(path.join(dir, 'sources.json'), sourceJSON);
    assertWriteActive(isActive);
    writeAtomic(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    published = true;
    return manifest;
  } finally {
    if (!published) {
      for (const [file, previous] of [['perspective.md', previousMarkdown], ['sources.json', previousSources]] as const) {
        try { if (previous === null) fs.unlinkSync(path.join(dir, file)); else writeAtomic(path.join(dir, file), previous); } catch { /* old snapshot/pointer still resolves committed content */ }
      }
      try { fs.unlinkSync(nextFile); } catch {}
    }
  }
}

export function updatePerspective(id: string, revision: number, patch: {
  name?: string; summary?: string; categories?: PerspectiveManifest['categories']; domains?: string[]; markdown?: string;
}): PerspectiveManifest {
  const allowed = ['name', 'summary', 'categories', 'domains', 'markdown'];
  if (Object.keys(patch).some(key => !allowed.includes(key))) throw new Error('Unexpected Brain update field.');
  if (patch.categories && (patch.categories.length === 0 || normalizePerspectiveCategories(patch.categories).length !== patch.categories.length)) throw new Error('Brain categories are invalid.');
  if (patch.domains && (patch.domains.length > 20 || patch.domains.some(value => typeof value !== 'string' || !value.trim() || value.length > 200))) throw new Error('Brain domains are invalid.');
  return withPerspectiveWriteLock(id, () => {
    const stored = writablePerspective(id, revision);
    const name = normalizePerspectiveIdentityName(patch.name ?? stored.manifest.name);
    if (!name) throw new Error('Brain name is invalid.');
    if (patch.summary !== undefined && (!patch.summary.trim() || patch.summary.length > 500)) throw new Error('Brain summary is invalid.');
    if (patch.markdown !== undefined && (!patch.markdown.trim() || Buffer.byteLength(patch.markdown) > MAX_MARKDOWN_BYTES)) throw new Error('Brain Markdown is invalid.');
    const { markdown: changedMarkdown, ...metadata } = patch;
    const manifest = { ...stored.manifest, ...metadata, name, revision: revision + 1, updatedAt: new Date().toISOString() };
    const sources = freezeLegacySources(id, stored);
    return publishRevision(id, stored, manifest, changedMarkdown?.trim() ?? stored.markdown, sources);
  });
}

function writablePerspective(id: string, revision: number) {
  const stored = readPerspective(id);
  if (!stored) throw storeError('Brain not found.', 404);
  if (stored.manifest.builtIn) throw storeError('Default Brains are read-only.', 409);
  if (stored.manifest.revision !== revision) throw storeError('Brain revision is no longer available.', 409);
  return stored;
}

/** Only logical editor IDs enter; source membership and all byte budgets are store-owned. */
export function writePerspectiveFile(id: string, revision: number, fileId: string, content: string, options: { isActive?: () => boolean } = {}): PerspectiveManifest {
  return withPerspectiveWriteLock(id, () => {
    assertWriteActive(options.isActive);
    const stored = writablePerspective(id, revision);
    const markdownFile = fileId === 'perspective.md';
    const match = /^transcript:(0|[1-9]\d*)$/.exec(fileId);
    const index = match ? Number(match[1]) : -1;
    if (!markdownFile && (!match || !stored.sources[index])) throw storeError('This editor file is read-only or unavailable.');
    if (markdownFile && !content.trim()) throw storeError('Brain Markdown must not be empty.');
    if (Buffer.byteLength(content) > (markdownFile ? MAX_MARKDOWN_BYTES : MAX_TRANSCRIPT_BYTES)) throw storeError('Brain editor file exceeds its byte limit.', 413);
    const data = readSourceSet(id, stored.sources);
    if (!markdownFile && data.reduce((sum, source, sourceIndex) => sum + Buffer.byteLength(sourceIndex === index ? content : source.transcript), 0) > 2 * 1024 * 1024) throw storeError('Brain sources exceed the read budget.', 413);
    const sources = freezeLegacySources(id, stored).map(source => ({ ...source }));
    const manifest = { ...stored.manifest, revision: revision + 1, updatedAt: new Date().toISOString(), ...(!markdownFile ? { sourcesEdited: true } : {}) };
    let created: string | null = null;
    try {
      if (!markdownFile) {
        const transcriptFile = `transcripts/edited-${randomUUID()}-${index}.txt`;
        created = path.join(perspectiveDir(id), transcriptFile);
        writeAtomic(created, content);
        sources[index] = { ...sources[index], transcriptFile, chars: content.length };
      }
      return publishRevision(id, stored, manifest, markdownFile ? content : stored.markdown, sources, options.isActive);
    } catch (error) { if (created) try { fs.unlinkSync(created); } catch {} throw error; }
  });
}

export function readPerspectiveReference(id: string): string | null {
  if (!isBuiltInPerspective(id)) return null;
  for (const dir of [DEFAULT_PERSPECTIVES_DIR, path.join(DEFAULT_PERSPECTIVES_DIR, 'brains')]) {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw storeError('Default Brain reference is unavailable.', 500);
  }
  return readRegular(path.join(DEFAULT_PERSPECTIVES_DIR, 'brains', `${id.slice('brain-'.length)}.md`), 2 * 1024 * 1024);
}

export function duplicatePerspective(id: string, name?: string, expectedRevision?: number): PerspectiveManifest {
  return withPerspectiveWriteLock(id, () => {
  const stored = readPerspective(id);
  if (!stored) throw Object.assign(new Error('Brain not found.'), { status: 404 });
  if (expectedRevision !== undefined && stored.manifest.revision !== expectedRevision) throw storeError('Brain revision is no longer available.', 409);
  const avatar = readPerspectiveAvatar(id);
  return savePerspective({
    ...stored.manifest, name: name ?? `${stored.manifest.name.slice(0, 90)} copy`, markdown: stored.markdown,
    sourcesEdited: stored.manifest.sourcesEdited,
    preserveFileWhitespace: true,
    sources: stored.manifest.builtIn
      ? (() => {
        const corpus = readPerspectiveReference(id);
        if (!corpus) throw new Error('Default Brain corpus is unavailable.');
        return Array.from({ length: Math.ceil(corpus.length / (32 * 1024)) }, (_, index) => ({
          id: `reference-${index + 1}`, kind: 'manual' as const, title: `${stored.manifest.name} reference ${index + 1}`,
          transcript: corpus.slice(index * 32 * 1024, (index + 1) * 32 * 1024),
        }));
      })()
      : readPerspectiveSourceTranscripts(id),
    ...(avatar ? { avatar: { bytes: avatar.bytes, mimeType: avatar.mimeType as 'image/jpeg' | 'image/png' | 'image/webp' } } : {}),
  });
  });
}
