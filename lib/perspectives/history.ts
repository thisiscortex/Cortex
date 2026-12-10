import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { BRAIN_SELECTION_HISTORY_DIR } from '@/lib/paths';
import { getScopedBrainOperationId, getScopedSessionSettings, scopedSessionSettingsKey, type SessionSettingsIdentity } from '@/lib/session-settings';
import { isPerspectiveRef, normalizePerspectiveIdentityName, type PerspectiveRef } from './types';
import { readPerspective } from './store';

export interface BrainHistoryEvent {
  schemaVersion: 1;
  eventId: string;
  sequence: number;
  /** Null denotes a legacy baseline whose change time is unknown. */
  selectedAt: number | null;
  ref: PerspectiveRef | null;
  displayName: string;
  avatarFile?: string;
  avatarVersion?: number;
  source: 'selection' | 'legacy' | 'baseline';
  /** First observation of an untimed baseline, never its historical switch time. */
  observedAt?: number;
}
export interface BrainHistoryQuery { before?: number; after?: number; limit?: number; cursor?: string }
export interface BrainHistoryPage { events: BrainHistoryEvent[]; nextCursor: string | null; hasMore: boolean; revision: string }

function failure(message: string, status = 500): Error { return Object.assign(new Error(message), { status }); }
function scope(identity: SessionSettingsIdentity): string {
  return createHash('sha256').update(scopedSessionSettingsKey(identity)).digest('hex');
}
function directory(identity: SessionSettingsIdentity): string { return path.join(BRAIN_SELECTION_HISTORY_DIR, scope(identity)); }
function ensureDirectory(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw failure('Brain history directory is invalid.');
}
function readJSON(file: string): unknown {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024) throw failure('Brain history record is invalid.');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw failure('Brain history record is corrupt.'); }
}
function writeJSON(file: string, value: unknown): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

/** Atomically publish an immutable PID/UUID claim, then reject contention.
 * Simultaneous claimants may both retry, but cannot both enter. A stale claim
 * is reclaimed by its unique name, never by unlinking a replacement owner's lock. */
export function withBrainHistoryLock<T>(identity: SessionSettingsIdentity, run: () => T): T {
  try { return usingBrainHistoryLock(identity, run); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOSPC') throw failure('Brain history could not be saved: disk is full.', 507);
    if (typeof code === 'string') throw failure(`Brain history could not be read or saved (${code}).`);
    throw error;
  }
}
function usingBrainHistoryLock<T>(identity: SessionSettingsIdentity, run: () => T): T {
  ensureDirectory(BRAIN_SELECTION_HISTORY_DIR);
  const locks = path.join(BRAIN_SELECTION_HISTORY_DIR, '.locks');
  ensureDirectory(locks);
  const claims = path.join(locks, scope(identity));
  ensureDirectory(claims);
  const ownName = `${process.pid}-${randomUUID()}`, ownPath = path.join(claims, ownName);
  fs.mkdirSync(ownPath, { mode: 0o700 });
  try {
    for (const claim of fs.readdirSync(claims)) {
      if (claim === ownName) continue;
      const match = /^([1-9]\d*)-[a-f0-9-]{36}$/.exec(claim);
      if (!match) throw failure('Brain history lock is invalid.');
      try { process.kill(Number(match[1]), 0); throw failure('Brain selection is busy. Retry after reading its state.', 409); }
      catch (probe) { if ((probe as NodeJS.ErrnoException).code !== 'ESRCH') throw probe; }
      try { fs.rmdirSync(path.join(claims, claim)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    ensureDirectory(directory(identity));
    return run();
  } finally { fs.rmdirSync(ownPath); }
}
function eventFile(dir: string, event: BrainHistoryEvent): string {
  return path.join(dir, `${String(event.sequence).padStart(16, '0')}.json`);
}
function filenames(dir: string): string[] {
  return fs.readdirSync(dir).filter(name => /^\d{16}\.json$/.test(name)).sort();
}
function parseEvent(value: unknown): BrainHistoryEvent {
  if (!value || typeof value !== 'object') throw failure('Brain history event is invalid.');
  const event = value as BrainHistoryEvent;
  if (event.schemaVersion !== 1 || !/^[a-f0-9-]{36}$/.test(event.eventId)
    || !Number.isSafeInteger(event.sequence) || event.sequence < 1
    || !(event.selectedAt === null || (Number.isSafeInteger(event.selectedAt) && event.selectedAt > 0))
    || !(event.ref === null || isPerspectiveRef(event.ref))
    || !['selection', 'legacy', 'baseline'].includes(event.source)
    || (event.selectedAt === null) !== (event.source === 'baseline')
    || (event.observedAt !== undefined && (!Number.isSafeInteger(event.observedAt) || event.observedAt <= 0 || event.source !== 'baseline'))
    || (event.avatarFile !== undefined && !/^avatar\.(png|jpg|webp)$/.test(event.avatarFile))
    || (event.avatarVersion !== undefined && (!Number.isSafeInteger(event.avatarVersion) || event.avatarVersion < 0))
    || !event.displayName || normalizePerspectiveIdentityName(event.displayName) !== event.displayName) throw failure('Brain history event is invalid.');
  return event;
}
function readEvent(file: string): BrainHistoryEvent {
  const event = parseEvent(readJSON(file));
  if (path.basename(file) !== 'pending.json' && path.basename(file) !== path.basename(eventFile(path.dirname(file), event))) throw failure('Brain history event sequence is invalid.');
  return event;
}
export function sameBrainRef(a: PerspectiveRef | null, b: PerspectiveRef | null): boolean {
  return a === null ? b === null : b !== null && a.id === b.id && a.revision === b.revision;
}
function snapshot(ref: PerspectiveRef | null): Pick<BrainHistoryEvent, 'ref' | 'displayName' | 'avatarFile' | 'avatarVersion'> {
  const stored = ref ? readPerspective(ref.id, ref.revision)?.manifest : null;
  const manifest = stored?.revision === ref?.revision ? stored : null;
  return {
    ref,
    displayName: ref ? normalizePerspectiveIdentityName(manifest?.name) || `Unavailable Brain (${ref.id})` : 'Normal',
    ...(manifest?.avatarFile ? { avatarFile: manifest.avatarFile, avatarVersion: manifest.avatarVersion } : {}),
  };
}

/** Must run under withBrainHistoryLock. Prepared events are visible only after
 * the atomic settings write carries the same receipt. */
export function recoverBrainHistory(identity: SessionSettingsIdentity): void {
  const dir = directory(identity), pending = path.join(dir, 'pending.json');
  if (!fs.existsSync(pending)) return;
  const event = readEvent(pending);
  if (getScopedBrainOperationId(identity) === event.eventId) {
    const destination = eventFile(dir, event);
    if (fs.existsSync(destination)) {
      if (JSON.stringify(readEvent(destination)) !== JSON.stringify(event)) throw failure('Brain history commit conflicts with an existing event.');
      fs.unlinkSync(pending);
    } else fs.renameSync(pending, destination);
  } else fs.unlinkSync(pending);
}

/** Import only timestamps actually recorded by the legacy timeline. A current
 * selection without a timeline becomes an explicitly untimed baseline. */
export function migrateBrainHistory(identity: SessionSettingsIdentity): void {
  const dir = directory(identity), marker = path.join(dir, 'migrated.json');
  if (fs.existsSync(marker)) {
    const value = readJSON(marker) as { schemaVersion?: number };
    if (value.schemaVersion !== 1) throw failure('Brain history migration marker is invalid.');
    return;
  }
  const settings = getScopedSessionSettings(identity);
  const existing = filenames(dir).map(file => readEvent(path.join(dir, file)));
  const rows = settings.perspectiveTimeline.length
    ? settings.perspectiveTimeline.map(row => ({ ...row, source: 'legacy' as const }))
    : settings.perspectiveRef ? [{ selectedAt: null, ref: settings.perspectiveRef, source: 'baseline' as const }] : [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const hex = createHash('sha256').update(`${scope(identity)}:legacy:${index}:${JSON.stringify(row)}`).digest('hex').slice(0, 32);
    const eventId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    if (existing.some(event => event.eventId === eventId)) continue;
    const event: BrainHistoryEvent = { schemaVersion: 1, eventId, sequence: existing.length + 1, selectedAt: row.selectedAt, ...snapshot(row.ref), source: row.source,
      ...(row.source === 'baseline' ? { observedAt: Date.now() } : {}) };
    writeJSON(eventFile(dir, event), event);
    existing.push(event);
  }
  writeJSON(marker, { schemaVersion: 1 });
}

/** An untimed pre-upgrade selection is known only from its first observation.
 * This preserves future turn avatars without assigning it to past turns. */
export function readBrainHistoryBaseline(identity: SessionSettingsIdentity): BrainHistoryEvent | null {
  const dir = directory(identity), first = filenames(dir)[0];
  if (!first) return null;
  const event = readEvent(path.join(dir, first));
  return event.source === 'baseline' ? event : null;
}
/** Prepare before changing settings, commit only after their matching receipt.
 * The caller must keep the scope lock through both operations. */
export function prepareBrainHistory(identity: SessionSettingsIdentity, ref: PerspectiveRef | null): BrainHistoryEvent {
  const dir = directory(identity), files = filenames(dir);
  const sequence = files.length ? Number(path.basename(files[files.length - 1], '.json')) + 1 : 1;
  const last = files.length ? readEvent(path.join(dir, files[files.length - 1])) : null;
  const event: BrainHistoryEvent = { schemaVersion: 1, eventId: randomUUID(), sequence, selectedAt: Math.max(Date.now(), last?.selectedAt || 0, last?.observedAt || 0), ...snapshot(ref), source: 'selection' };
  writeJSON(path.join(dir, 'pending.json'), event);
  return event;
}
function queryError(): never { throw failure('Brain history range or cursor is invalid.', 400); }
export function validateBrainHistoryQuery(query: BrainHistoryQuery): number {
  const limit = query.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) queryError();
  for (const value of [query.before, query.after]) if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) queryError();
  if (query.before !== undefined && query.after !== undefined && query.after > query.before) queryError();
  if (query.cursor !== undefined && (typeof query.cursor !== 'string' || !query.cursor.length || query.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(query.cursor))) queryError();
  return limit;
}
/** Bounded newest-first pages, each page ordered chronologically for rendering.
 * Cursor binds both identity and timestamp range; equal timestamps use sequence. */
export function readBrainHistoryPage(identity: SessionSettingsIdentity, query: BrainHistoryQuery = {}): BrainHistoryPage {
  const limit = validateBrainHistoryQuery(query), dir = directory(identity);
  const binding = createHash('sha256').update(JSON.stringify([scope(identity), query.before ?? null, query.after ?? null])).digest('hex');
  let sequenceBefore = Number.MAX_SAFE_INTEGER;
  if (query.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
      if (decoded.scope !== binding || !Number.isSafeInteger(decoded.before) || decoded.before < 1) queryError();
      sequenceBefore = decoded.before;
    } catch { queryError(); }
  }
  const files = filenames(dir);
  const events: BrainHistoryEvent[] = [];
  for (let index = files.length - 1; index >= 0 && events.length <= limit; index--) {
    if (Number(path.basename(files[index], '.json')) >= sequenceBefore) continue;
    const event = readEvent(path.join(dir, files[index]));
    if (query.after !== undefined && (event.selectedAt === null || event.selectedAt < query.after)) continue;
    if (query.before !== undefined && event.selectedAt !== null && event.selectedAt > query.before) continue;
    events.push(event);
  }
  const hasMore = events.length > limit;
  if (hasMore) events.pop();
  events.reverse();
  return { events, hasMore,
    nextCursor: hasMore ? Buffer.from(JSON.stringify({ scope: binding, before: events[0].sequence })).toString('base64url') : null,
    revision: files.length ? String(Number(path.basename(files[files.length - 1], '.json'))) : '0' };
}

export function deleteBrainHistory(identity: SessionSettingsIdentity): void {
  if (!fs.existsSync(BRAIN_SELECTION_HISTORY_DIR)) return;
  withBrainHistoryLock(identity, () => fs.rmSync(directory(identity), { recursive: true, force: true }));
}
