import type { InstalledAppInspection, InstalledAppsBridge, InstalledAppSourceContextValue } from './types';

type MiniAppInspector = Pick<InstalledAppsBridge, 'inspect' | 'resolveProject'>;

export interface MiniAppCandidateSelection {
  path: string;
  source: InstalledAppSourceContextValue;
  inspection: InstalledAppInspection;
}

export const MINI_APP_INSPECTION_RETRY_DELAYS_MS = [0, 250, 750, 2_000] as const;

/**
 * Inspect the newest valid HTML candidate, retrying only the bounded discovery
 * window. Electron's installed-app host can become ready just after the first
 * renderer paint; a one-shot failure used to hide the project bar until the
 * user changed sessions.
 */
export async function inspectMiniAppSessionCandidates({
  source,
  paths,
  getBridge,
  retryDelaysMs = MINI_APP_INSPECTION_RETRY_DELAYS_MS,
  wait = (delayMs: number) => new Promise<void>((resolve) => setTimeout(resolve, delayMs)),
  cancelled = () => false,
}: {
  source: InstalledAppSourceContextValue;
  paths: readonly string[];
  getBridge: () => MiniAppInspector | null;
  retryDelaysMs?: readonly number[];
  wait?: (delayMs: number) => Promise<void>;
  cancelled?: () => boolean;
}): Promise<MiniAppCandidateSelection | null> {
  for (const delayMs of retryDelaysMs) {
    if (delayMs > 0) await wait(delayMs);
    if (cancelled()) return null;
    const bridge = getBridge();
    if (!bridge) continue;
    for (const path of paths) {
      try {
        const inspection = await bridge.inspect({ ...source, path });
        if (cancelled()) return null;
        return { path, source, inspection };
      } catch {
        if (cancelled()) return null;
      }
    }
    try {
      const remembered = await bridge.resolveProject(source);
      if (cancelled()) return null;
      if (remembered.project) return remembered.project;
    } catch {
      if (cancelled()) return null;
    }
  }
  return null;
}
