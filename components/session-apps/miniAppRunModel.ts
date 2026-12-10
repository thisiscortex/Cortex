// Turns what the desktop bridges report into one row per mini app for the
// session toolbar. Pure, so the status rules can be verified without a window.

import type { InstalledAppRunState } from '../installed-apps/types';
import type { MiniAppSummary } from '../cortex-builder/mini-app/useMiniApps';

export type MiniAppRunStatus = 'running' | 'starting' | 'failed' | 'idle';

export type MiniAppSurface = 'preview' | 'window' | 'app' | 'background' | 'dev';

export interface MiniAppRunRowModel {
  app: MiniAppSummary;
  status: MiniAppRunStatus;
  /** Everything running for this app right now. */
  surfaces: MiniAppSurface[];
  /** Set for an app installed with "Install as app". */
  installed: InstalledAppRunState | null;
  /** The development process's own failure, when it failed. */
  message: string | null;
}

export function miniAppRunRow(app: MiniAppSummary, installed: InstalledAppRunState | null, previewOpen: boolean): MiniAppRunRowModel {
  const dev = installed?.dev ?? null;
  const surfaces: MiniAppSurface[] = [];
  if (previewOpen) surfaces.push('preview');
  if (installed && installed.windows > 0) surfaces.push('window');
  if (installed?.nativeRunning) surfaces.push('app');
  if (installed?.background) surfaces.push('background');
  if (dev?.running) surfaces.push('dev');
  const status: MiniAppRunStatus = dev?.state === 'starting' ? 'starting'
    : surfaces.length ? 'running'
      : dev?.state === 'failed' ? 'failed'
        : 'idle';
  return { app, status, surfaces, installed, message: dev?.state === 'failed' ? dev.message ?? null : null };
}

/** In the catalog's order: a row never moves under the pointer when it starts or stops. */
export function miniAppRunRows(apps: MiniAppSummary[], installed: InstalledAppRunState[], openPreviews: ReadonlySet<string>): MiniAppRunRowModel[] {
  const byId = new Map(installed.map((state) => [state.id, state]));
  return apps.map((app) => miniAppRunRow(app, app.installedAppId ? byId.get(app.installedAppId) ?? null : null, openPreviews.has(app.key)));
}

export function isMiniAppActive(row: MiniAppRunRowModel): boolean {
  return row.status === 'running' || row.status === 'starting';
}

export function matchesMiniAppQuery(row: MiniAppRunRowModel, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || row.app.name.toLowerCase().includes(needle) || row.app.path.toLowerCase().includes(needle);
}
