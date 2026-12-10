// The mini app sources Cortex Builder can work with. Two kinds:
//  - generated: Builder created the project folder (~/Documents/Cortex Mini
//    Apps/<id>/) and opened an ordinary Cortex chat there to write it;
//  - installed: any HTML app the user installed with "Install as app" from any
//    chat (lib/installed-apps). Builder is where an app goes to be packaged or
//    published, so every installed app is a source too.
// Builder's own records live in its state dir, never inside the project: the
// project stays exactly what the chat wrote, and Cortex detects it the same
// way as any other Mini App (cortex-miniapp.json when present, else the HTML).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { BUILDER_DIR } from '../paths';
import { listInstalledApps } from '../installed-apps/store';
import { readMiniAppManifest } from '../installed-apps/miniapp-manifest';
import { ENGINE_KINDS, type EngineKind } from '../engines/types';
import { projectSlugForCwd } from '../project-label';
import {
  readSessionCatalog,
  refreshSessionCatalog,
  sessionCatalogNeedsRefresh,
} from '../session-catalog/service';

export const MINI_APP_TEMPLATE_IDS = ['blank', 'assistant', 'dashboard', 'utility'] as const;
export type MiniAppTemplateId = (typeof MINI_APP_TEMPLATE_IDS)[number];

export const MINI_APP_IDEA_MAX = 2_000;
const INDEX_FILE = path.join(BUILDER_DIR, 'miniapps.json');
const DEFAULT_ENTRY = 'index.html';
const ENTRY_MAX_BYTES = 2 * 1024 * 1024;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The agent session that wrote the app: what proves, to Cortex, that a later chat in the folder shows the same app. */
export interface MiniAppOrigin {
  provider: string;
  slug: string;
  sessionId: string;
  /** Absolute HTML entry the session wrote. */
  path: string;
}

interface GeneratedMiniApp {
  id: string;
  name: string;
  template: MiniAppTemplateId;
  idea: string;
  path: string;
  createdAt: string;
  origin?: MiniAppOrigin;
  /** HTML file name of an app that was uninstalled, when it is not index.html. */
  entry?: string;
  /** `app:` keys it was installed under; Builder may have records there. */
  formerKeys?: string[];
}

interface MiniAppsIndex {
  version: 1;
  apps: GeneratedMiniApp[];
  /** Folders whose app the user deleted while keeping the files: not adopted again. */
  dismissed?: string[];
}

export interface MiniAppSource {
  /** `gen:<id>` for a Builder project, `app:<installed id>` for an installed app. */
  key: string;
  kind: 'generated' | 'installed';
  name: string;
  /** Project folder the chat works in. */
  path: string;
  /** Absolute HTML entry, or null before the chat has written it. */
  entry: string | null;
  idea: string;
  installedAppId: string | null;
  updatedAt: string;
  /** The session that wrote it, when known; a new chat in the folder inspects through it. */
  origin: MiniAppOrigin | null;
}

const TEMPLATE_BRIEFS: Record<MiniAppTemplateId, string> = {
  blank: 'Keep it minimal: a clean single-window layout with only what the idea needs.',
  assistant: 'It is an AI assistant app: answers come from AI through window.cortexApp.llm.invoke.',
  dashboard: 'It is a data dashboard: summary tiles plus one or two charts drawn with inline SVG or canvas.',
  utility: 'It is a small focused desktop utility with one primary action and clear feedback.',
};

export class MiniAppError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

export function miniAppsRoot(): string {
  return path.join(os.homedir(), 'Documents', 'Cortex Mini Apps');
}

function readIndex(): MiniAppsIndex {
  try {
    const raw = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (raw?.version === 1 && Array.isArray(raw.apps)) {
      return {
        version: 1,
        apps: raw.apps.filter((app: GeneratedMiniApp) => app && ID_PATTERN.test(app.id) && typeof app.path === 'string'),
        dismissed: Array.isArray(raw.dismissed) ? raw.dismissed.filter((item: unknown) => typeof item === 'string') : [],
      };
    }
  } catch { /* missing or unreadable: no generated apps */ }
  return { version: 1, apps: [] };
}

function writeIndex(index: MiniAppsIndex): void {
  fs.mkdirSync(BUILDER_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${INDEX_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, INDEX_FILE);
}

/** The project's HTML entry: cortex-miniapp.json `entry` when the project has
 *  one, otherwise index.html. Null until that file exists. */
function projectEntry(dir: string, recorded?: string): { entry: string | null; name: string | null } {
  let entry = recorded && recorded === path.basename(recorded) ? recorded : DEFAULT_ENTRY;
  let name: string | null = null;
  try {
    const manifest = readMiniAppManifest(dir)?.manifest;
    if (manifest) {
      entry = manifest.entry;
      name = manifest.name ?? null;
    }
  } catch { /* an invalid manifest falls back to the default entry */ }
  const absolute = path.join(dir, entry);
  return { entry: fs.statSync(absolute, { throwIfNoEntry: false })?.isFile() ? absolute : null, name };
}

function mtime(file: string): string {
  return (fs.statSync(file, { throwIfNoEntry: false })?.mtime ?? new Date(0)).toISOString();
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** The entry's <title>: what to call an app with no manifest name. */
export function htmlTitle(entry: string): string | null {
  try {
    if (fs.statSync(entry).size > ENTRY_MAX_BYTES) return null;
    const title = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(fs.readFileSync(entry, 'utf8'))?.[1];
    return title?.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]).replace(/\s+/g, ' ').trim().slice(0, 60) || null;
  } catch {
    return null;
  }
}

/** The `gen:` key of the Builder project in `dir`, which installing it replaces with an `app:` key. */
export function builderProjectKey(dir: string): string | null {
  const project = readIndex().apps.find((app) => app.path === dir);
  return project ? `gen:${project.id}` : null;
}

/** The `app:` keys the project in `dir` was installed under before. */
export function builderFormerKeys(dir: string): string[] {
  const keys = readIndex().apps.find((app) => app.path === dir)?.formerKeys;
  return Array.isArray(keys) ? keys.filter((key) => typeof key === 'string' && key.startsWith('app:')) : [];
}

/**
 * An uninstalled app stays in the list as the project of its folder, under the
 * name it was installed with, and keeps what Builder recorded for it. Nothing
 * in the folder is changed.
 */
export function keepUninstalledMiniApp(app: { id: string; title: string; source: MiniAppOrigin }): void {
  const file = app.source.path;
  const dir = path.dirname(file);
  if (dir === os.homedir() || dir === path.parse(dir).root || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return;
  // Another app still installed from the folder already lists it.
  if (listInstalledApps().some((other) => other.id !== app.id && path.dirname(other.source.path) === dir)) return;
  const index = readIndex();
  const known = index.apps.find((item) => item.path === dir);
  const { provider, slug, sessionId } = app.source;
  const project: GeneratedMiniApp = known ?? {
    id: idFromName(path.basename(dir)), name: app.title, template: 'blank', idea: '', path: dir,
    createdAt: new Date().toISOString(), origin: { provider, slug, sessionId, path: file },
  };
  const updated: GeneratedMiniApp = {
    ...project,
    name: app.title,
    entry: path.basename(file),
    formerKeys: [...new Set([...(project.formerKeys ?? []), `app:${app.id}`])],
  };
  writeIndex({
    version: 1,
    apps: known ? index.apps.map((item) => item === known ? updated : item) : [...index.apps, updated],
    dismissed: (index.dismissed ?? []).filter((item) => item !== dir),
  });
}

/** Every source, newest first. A Builder project that was also installed shows once, as installed. */
export function listMiniAppSources(): MiniAppSource[] {
  const installed = listInstalledApps().map((app): MiniAppSource => ({
    key: `app:${app.id}`,
    kind: 'installed',
    name: app.title,
    path: path.dirname(app.source.path),
    entry: fs.existsSync(app.source.path) ? app.source.path : null,
    idea: '',
    installedAppId: app.id,
    updatedAt: app.updatedAt,
    origin: { provider: app.source.provider, slug: app.source.slug, sessionId: app.source.sessionId, path: app.source.path },
  }));
  const installedPaths = new Set(installed.map((app) => app.path));
  const generated = readIndex().apps
    .filter((app) => fs.existsSync(app.path) && !installedPaths.has(app.path))
    .map((app): MiniAppSource => {
      const { entry, name } = projectEntry(app.path, app.entry);
      return {
        key: `gen:${app.id}`,
        kind: 'generated',
        name: name ?? app.name,
        path: app.path,
        entry,
        idea: app.idea,
        installedAppId: null,
        updatedAt: entry ? mtime(entry) : app.createdAt,
        origin: app.origin ?? null,
      };
    });
  // Keep the idea of a generated app once it is installed.
  const ideas = new Map(readIndex().apps.map((app) => [app.path, app.idea]));
  for (const app of installed) app.idea = ideas.get(app.path) ?? '';
  return [...generated, ...installed].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function parseMiniAppCreateInput(body: { template?: unknown; idea?: unknown }) {
  if (!MINI_APP_TEMPLATE_IDS.includes(body.template as MiniAppTemplateId)) {
    throw new MiniAppError('Unknown mini app template', 'MINI_APP_TEMPLATE_INVALID');
  }
  const idea = typeof body.idea === 'string' ? body.idea.trim() : '';
  if (!idea) throw new MiniAppError('Describe your app first', 'MINI_APP_IDEA_MISSING');
  if (idea.length > MINI_APP_IDEA_MAX) throw new MiniAppError('The description is too long', 'MINI_APP_IDEA_TOO_LONG');
  return { template: body.template as MiniAppTemplateId, idea };
}

/** A working name from the first words of the idea; the chat may rename the app later. */
function nameFromIdea(idea: string): string {
  const words = idea.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 4);
  const name = words.join(' ');
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Mini app';
}

function idFromName(name: string): string {
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mini-app';
  return `${slug}-${randomBytes(3).toString('hex')}`;
}

/** Creates an empty project folder and remembers it; the chat writes the source. */
export function createMiniApp(input: { template: MiniAppTemplateId; idea: string }): { source: MiniAppSource; prompt: string } {
  const name = nameFromIdea(input.idea);
  const id = idFromName(name);
  const dir = path.join(miniAppsRoot(), id);
  fs.mkdirSync(miniAppsRoot(), { recursive: true });
  fs.mkdirSync(dir); // never reuses an existing folder
  const app: GeneratedMiniApp = { id, name, template: input.template, idea: input.idea, path: dir, createdAt: new Date().toISOString() };
  const index = readIndex();
  writeIndex({ ...index, apps: [...index.apps, app] });
  return {
    source: { key: `gen:${id}`, kind: 'generated', name, path: dir, entry: null, idea: input.idea, installedAppId: null, updatedAt: app.createdAt, origin: null },
    prompt: miniAppGeneratePrompt(app),
  };
}

/**
 * Remembers a folder where a chat wrote a mini app (any folder, not only
 * ~/Documents/Cortex Mini Apps) so Builder lists it as a target and the sidebar
 * marks it. The folder must already hold the app's entry; nothing in it is
 * changed. Idempotent.
 */
function parseOrigin(raw: unknown): MiniAppOrigin | undefined {
  const value = raw as Partial<MiniAppOrigin> | null | undefined;
  if (!value || typeof value !== 'object') return undefined;
  const { provider, slug, sessionId, path: entry } = value;
  if ([provider, slug, sessionId, entry].some((item) => typeof item !== 'string' || !item || item.length > 4096 || /[\0\r\n]/.test(item))) return undefined;
  return { provider: provider!, slug: slug!, sessionId: sessionId!, path: entry! };
}

export function adoptMiniApp(rawDir: unknown, rawOrigin?: unknown): { source: MiniAppSource | null } {
  if (typeof rawDir !== 'string' || !path.isAbsolute(rawDir)) throw new MiniAppError('Choose a project folder', 'MINI_APP_PATH_INVALID');
  const dir = path.resolve(rawDir);
  // Any folder the user opened a chat in may hold the app (Downloads, a drive), but
  // never the home folder or a filesystem root themselves.
  if (dir === os.homedir() || dir === path.parse(dir).root || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new MiniAppError('Choose the mini app\'s own project folder', 'MINI_APP_PATH_INVALID');
  }
  const origin = parseOrigin(rawOrigin);
  const existing = listMiniAppSources().find((item) => item.path === dir);
  if (existing) {
    // Remember the writing session once, so a new chat in this folder can show the app too.
    const index = readIndex();
    const entry = index.apps.find((app) => app.path === dir);
    if (origin && entry && !entry.origin) {
      entry.origin = origin;
      writeIndex(index);
      return { source: listMiniAppSources().find((item) => item.path === dir) ?? existing };
    }
    return { source: existing };
  }
  if (readIndex().dismissed?.includes(dir)) return { source: null };
  const { entry, name } = projectEntry(dir);
  if (!entry) return { source: null }; // the chat has not written the app yet
  const id = idFromName(path.basename(dir));
  const app: GeneratedMiniApp = { id, name: name ?? htmlTitle(entry) ?? path.basename(dir), template: 'blank', idea: '', path: dir, createdAt: new Date().toISOString(), ...(origin ? { origin } : {}) };
  const index = readIndex();
  writeIndex({ ...index, apps: [...index.apps, app] });
  return { source: listMiniAppSources().find((item) => item.path === dir) ?? null };
}

/** Drops Builder's record of a deleted app. When its files stay, the folder is
 *  remembered so the chat that wrote it does not bring the app back. */
export function forgetMiniAppFolder(dir: string): void {
  const index = readIndex();
  const kept = fs.existsSync(dir);
  const dismissed = (index.dismissed ?? []).filter((item) => item !== dir);
  writeIndex({ version: 1, apps: index.apps.filter((app) => app.path !== dir), dismissed: kept ? [...dismissed, dir] : dismissed });
}

/** The entry HTML of one source for the studio's sandboxed preview, or null before it exists. */
export function readMiniAppEntry(key: string): string | null {
  const source = listMiniAppSources().find((item) => item.key === key);
  if (!source) throw new MiniAppError('Mini app not found', 'MINI_APP_NOT_FOUND');
  if (!source.entry) return null;
  if (fs.statSync(source.entry).size > ENTRY_MAX_BYTES) throw new MiniAppError('The mini app entry is too large to preview', 'MINI_APP_ENTRY_TOO_LARGE');
  return fs.readFileSync(source.entry, 'utf8');
}

export interface MiniAppChat {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  title: string;
}

/** The newest chat any provider has in this folder, from the session catalog. */
export async function latestChatInFolder(dir: string): Promise<MiniAppChat | null> {
  const slug = projectSlugForCwd(dir);
  let best: (MiniAppChat & { updatedAt: number }) | null = null;
  for (const provider of ENGINE_KINDS) {
    try {
      // The generating chat may be newer than the cached catalog.
      if (!readSessionCatalog(provider) || sessionCatalogNeedsRefresh(provider)) await refreshSessionCatalog(provider);
      for (const row of readSessionCatalog(provider)?.rows ?? []) {
        if (row.slug !== slug || (best && best.updatedAt >= row.updatedAt)) continue;
        best = { provider, slug: row.slug, sessionId: row.sessionId, title: row.title, updatedAt: row.updatedAt };
      }
    } catch { /* a provider whose catalog cannot load has no chat here */ }
  }
  return best ? { provider: best.provider, slug: best.slug, sessionId: best.sessionId, title: best.title } : null;
}

/** The chat to resume for a source: the newest chat in its folder, else the
 *  session that wrote it (which may work from another folder). Null means start
 *  a new chat there. */
export async function resolveMiniAppChat(key: string): Promise<MiniAppChat | null> {
  const source = listMiniAppSources().find((item) => item.key === key);
  if (!source) throw new MiniAppError('Mini app not found', 'MINI_APP_NOT_FOUND');
  const latest = await latestChatInFolder(source.path);
  if (latest) return latest;
  // The writing session only while it still exists: resuming a deleted one
  // would open an error instead of a new chat.
  const origin = source.origin;
  const provider = ENGINE_KINDS.find((kind) => kind === origin?.provider);
  if (!origin || !provider) return null;
  const row = readSessionCatalog(provider)?.rows.find((item) => item.sessionId === origin.sessionId);
  return row ? { provider, slug: row.slug, sessionId: row.sessionId, title: row.title } : null;
}

/** First message of the chat that builds the app. Its wording triggers Cortex's
 *  app-authoring guidance (lib/installed-apps/authoring-guidance), which owns
 *  the runtime contract; this only adds what Builder knows. */
function miniAppGeneratePrompt(app: GeneratedMiniApp): string {
  return [
    `Build a mini app for Cortex: ${app.idea}`,
    '',
    TEMPLATE_BRIEFS[app.template],
    '',
    `Write it in the current folder with ${DEFAULT_ENTRY} as the entry, using local assets only (no CDNs or remote assets).`,
    'Make it a polished app that fits a small desktop window (about 480x640) and resizes cleanly.',
    'Keep app data in window.cortexApp.storage when it is available.',
    `When ${DEFAULT_ENTRY} is ready, tell me so I can preview it or use “Install as app”.`,
  ].join('\n');
}
