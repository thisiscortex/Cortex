interface DiskSpaceBridge { openStorage?: () => Promise<boolean> }
const bridge = (): DiskSpaceBridge | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { claudeSessions?: { diskSpace?: DiskSpaceBridge } }).claudeSessions?.diskSpace;

/** Hidden in plain web: only the Electron bridge can open the OS storage settings. */
export const storageSettingsAvailable = () => typeof bridge()?.openStorage === 'function';
export async function openStorageSettings(): Promise<boolean> {
  try { return (await bridge()?.openStorage?.()) === true; } catch { return false; }
}
