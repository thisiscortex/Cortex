import type { InstalledAppsBridge } from './types';

export function installedAppsBridge(): InstalledAppsBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { claudeSessions?: { installedApps?: InstalledAppsBridge } }).claudeSessions?.installedApps ?? null;
}
