import fs from 'fs';
import path from 'path';
import notesFile from '@/release-notes.json';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import { isNewerReleaseTag, normalizeTag } from '@/lib/version-tag';

/**
 * "What's new" after an update. Release notes ship INSIDE the app (release-notes.json at the repo
 * root, bundled because the API route imports it), so they are readable offline and always match
 * the build that is running. The last version the user saw lives in the data dir, which an update
 * never replaces (unlike the .app bundle).
 *
 * Decision table (resolveWhatsNew):
 *  - dev build / unparseable tag      -> nothing
 *  - no record yet (first install)    -> record the current tag, show nothing (it is not an update)
 *  - same tag as last seen            -> nothing
 *  - older than last seen (rollback)  -> record, show nothing
 *  - newer, notes exist for the gap   -> show them (at most MAX_RELEASES, newest first)
 *  - newer, no notes for the gap      -> record, show nothing (most daily builds have no notes)
 */

export type Localized = string | Record<string, string>;
export type ReleaseNoteKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNoteItem { kind: ReleaseNoteKind; text: Localized }
export interface ReleaseNote { tag: string; date?: string; title?: Localized; items: ReleaseNoteItem[] }

export const MAX_RELEASES = 3;
const DOTTED = /^\d+(?:\.\d+)*$/;
const KINDS = new Set<string>(['new', 'improved', 'fixed']);

export function releaseNotesStatePath(): string {
  return path.join(CORTEX_DATA_DIR, 'whats-new.json');
}

function validLocalized(value: unknown): value is Localized {
  if (typeof value === 'string') return value.trim().length > 0;
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as Record<string, unknown>).en === 'string'
    && Object.values(value as Record<string, unknown>).every((v) => typeof v === 'string');
}

/** Keeps well-formed entries only; a bad entry is dropped instead of breaking the popup. */
export function sanitizeReleases(input: unknown): ReleaseNote[] {
  const releases = (input as { releases?: unknown } | null)?.releases;
  if (!Array.isArray(releases)) return [];
  const out: ReleaseNote[] = [];
  for (const raw of releases) {
    const r = raw as Partial<ReleaseNote> | null;
    if (!r || typeof r.tag !== 'string' || !DOTTED.test(normalizeTag(r.tag)) || !Array.isArray(r.items)) continue;
    const items = r.items.filter((i): i is ReleaseNoteItem => !!i && KINDS.has((i as ReleaseNoteItem).kind) && validLocalized((i as ReleaseNoteItem).text));
    if (!items.length) continue;
    out.push({
      tag: normalizeTag(r.tag),
      ...(typeof r.date === 'string' ? { date: r.date } : {}),
      ...(r.title !== undefined && validLocalized(r.title) ? { title: r.title } : {}),
      items,
    });
  }
  return out;
}

export type WhatsNewDecision =
  | { action: 'none' }
  | { action: 'record' }
  | { action: 'show'; releases: ReleaseNote[] };

export function resolveWhatsNew(input: { current: string; lastSeen: string | null; releases: ReleaseNote[] }): WhatsNewDecision {
  const current = normalizeTag(input.current || '');
  if (!DOTTED.test(current)) return { action: 'none' };
  if (!input.lastSeen) return { action: 'record' };
  const last = normalizeTag(input.lastSeen);
  if (!DOTTED.test(last)) return { action: 'record' };
  if (isNewerReleaseTag(current, last)) return { action: 'record' }; // rollback
  if (!isNewerReleaseTag(last, current)) return { action: 'none' }; // same version
  const unseen = input.releases
    .filter((r) => isNewerReleaseTag(last, r.tag) && !isNewerReleaseTag(current, r.tag))
    .sort((a, b) => (isNewerReleaseTag(a.tag, b.tag) ? 1 : -1))
    .slice(0, MAX_RELEASES);
  return unseen.length ? { action: 'show', releases: unseen } : { action: 'record' };
}

export function readLastSeenTag(file = releaseNotesStatePath()): string | null {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as { lastSeenTag?: unknown };
    return typeof value.lastSeenTag === 'string' && value.lastSeenTag ? value.lastSeenTag : null;
  } catch {
    return null;
  }
}

export function writeLastSeenTag(tag: string, file = releaseNotesStatePath()): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ schema: 1, lastSeenTag: normalizeTag(tag), at: Date.now() }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function bundledReleases(): ReleaseNote[] {
  return sanitizeReleases(notesFile);
}

/** Decides and, when nothing should be shown, records the current tag so the decision is made once. */
export function whatsNewForBuild(currentTag: string, options: { updateRunning?: boolean; file?: string; releases?: ReleaseNote[] } = {}): { releases: ReleaseNote[]; tag: string; deferred?: boolean } {
  const file = options.file ?? releaseNotesStatePath();
  const tag = normalizeTag(currentTag || '');
  const decision = resolveWhatsNew({ current: tag, lastSeen: readLastSeenTag(file), releases: options.releases ?? bundledReleases() });
  if (decision.action === 'show') {
    // Never stack the notes on the installer's own progress popup; ask again once it is done.
    return options.updateRunning ? { releases: [], tag, deferred: true } : { releases: decision.releases, tag };
  }
  if (decision.action === 'record') {
    try { writeLastSeenTag(tag, file); } catch { /* read-only data dir: try again next launch */ }
  }
  return { releases: [], tag };
}
