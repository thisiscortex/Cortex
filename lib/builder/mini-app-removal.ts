// What deleting one mini app would do, and the records to drop afterwards. The
// desktop app does the deleting (it owns the launcher, the app's data and the
// system Trash); sessions are deleted through the ordinary session route.

import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '../engines';
import { ENGINE_KINDS, type EngineKind } from '../engines/types';
import { forgetMiniAppProjectAssociations } from '../installed-apps/project-associations';
import { isAppOwnedFolder } from '../installed-apps/session-apps-dir';
import { projectSlugForCwd } from '../project-label';
import { readSessionCatalog, refreshSessionCatalog, sessionCatalogNeedsRefresh } from '../session-catalog/service';
import { forgetMiniAppFolder, listMiniAppSources, MiniAppError, miniAppsRoot, type MiniAppSource } from './mini-apps';

export interface MiniAppRemovalSession {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  title: string;
  /** It also wrote another app that stays, so it is not offered for deletion. */
  shared: boolean;
}

export interface MiniAppRemovalPlan {
  key: string;
  name: string;
  folder: string;
  entry: string | null;
  installedAppId: string | null;
  /** The folder holds only this app and goes to the Trash; otherwise its files stay. */
  removesFolder: boolean;
  sessions: MiniAppRemovalSession[];
}

const sessionKey = (item: { provider: string; sessionId: string }) => `${item.provider}\n${item.sessionId}`;

/** The chats that are about this app: the ones in its own folder, and the one that wrote it. */
async function appSessions(source: MiniAppSource, others: MiniAppSource[], ownFolder: boolean): Promise<MiniAppRemovalSession[]> {
  const writers = new Set(others.flatMap((item) => item.origin ? [sessionKey(item.origin)] : []));
  const origin = source.origin;
  const slug = projectSlugForCwd(source.path);
  const found: MiniAppRemovalSession[] = [];
  for (const provider of ENGINE_KINDS) {
    if (!getEngine(provider).deleteSession) continue;
    try {
      if (!readSessionCatalog(provider) || sessionCatalogNeedsRefresh(provider)) await refreshSessionCatalog(provider);
      for (const row of readSessionCatalog(provider)?.rows ?? []) {
        const wrote = origin?.provider === provider && origin.sessionId === row.sessionId;
        if (!wrote && !(ownFolder && row.slug === slug)) continue;
        found.push({ provider, slug: row.slug, sessionId: row.sessionId, title: row.title, shared: writers.has(sessionKey({ provider, sessionId: row.sessionId })) });
      }
    } catch { /* a provider whose catalog cannot load offers nothing to delete */ }
  }
  return found;
}

export async function planMiniAppRemoval(key: unknown): Promise<MiniAppRemovalPlan> {
  const sources = listMiniAppSources();
  const source = sources.find((item) => item.key === key);
  if (!source) throw new MiniAppError('Mini app not found', 'MINI_APP_NOT_FOUND');
  const others = sources.filter((item) => item.key !== source.key);
  // A folder another app lives in (or under) is not this app's to remove.
  const inside = `${source.path}${path.sep}`;
  const alone = !others.some((item) => item.path === source.path || item.path.startsWith(inside));
  const ownFolder = alone && isAppOwnedFolder(source.path, miniAppsRoot())
    && fs.lstatSync(source.path, { throwIfNoEntry: false })?.isDirectory() === true;
  return {
    key: source.key,
    name: source.name,
    folder: source.path,
    entry: source.entry,
    installedAppId: source.installedAppId,
    removesFolder: ownFolder,
    sessions: await appSessions(source, others, ownFolder),
  };
}

/** Called once the app is uninstalled and its folder, if it owned one, is gone. */
export function forgetRemovedMiniApp(folder: unknown): void {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new MiniAppError('Choose a project folder', 'MINI_APP_PATH_INVALID');
  // Another app still in the folder keeps its records.
  if (listMiniAppSources().some((item) => item.kind === 'installed' && item.path === folder)) return;
  forgetMiniAppFolder(folder);
  forgetMiniAppProjectAssociations(folder);
}
