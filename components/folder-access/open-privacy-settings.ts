import type { FolderAccessSettingsPane } from '@/lib/folder-access/area';

interface PrivacySettingsBridge {
  openFilesAndFoldersSettings?: (pane?: FolderAccessSettingsPane) => Promise<boolean>;
}

const bridge = (): PrivacySettingsBridge | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { claudeSessions?: PrivacySettingsBridge }).claudeSessions;

/** Only the macOS Electron bridge can open System Settings; hidden elsewhere. */
export const privacySettingsAvailable = () => typeof bridge()?.openFilesAndFoldersSettings === 'function';

export async function openPrivacySettings(pane: FolderAccessSettingsPane): Promise<boolean> {
  try { return (await bridge()?.openFilesAndFoldersSettings?.(pane)) === true; } catch { return false; }
}
