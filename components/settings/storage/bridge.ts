export interface StorageClearOptions {
  message: string;
  detail: string;
  confirm: string;
  cancel: string;
}
export interface StorageClearResult { ok: boolean; reason?: string; restarted?: boolean }

/** Folders the main process can reveal; it resolves each to a fixed path. */
export const STORAGE_FOLDER_IDS = [
  'cortex', 'state', 'claude', 'claudeDesktop', 'codex', 'codexDesktop',
  'appstore', 'modelsHf', 'modelsOllama', 'grok', 'kimi', 'meta', 'local', 'temp',
] as const;
export type StorageFolderId = typeof STORAGE_FOLDER_IDS[number];

interface StorageBridge {
  folders?: () => Promise<unknown>;
  reveal?: (target?: StorageFolderId) => Promise<boolean>;
  clearCacheAndRestart?: (options: StorageClearOptions) => Promise<StorageClearResult>;
}

const bridge = (): StorageBridge | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { claudeSessions?: { storage?: StorageBridge } }).claudeSessions?.storage;

/** Both actions need Electron; the plain web build hides them. */
export const canRevealStorage = () => typeof bridge()?.reveal === 'function';
export const canClearCache = () => typeof bridge()?.clearCacheAndRestart === 'function';

export interface StorageFolderList {
  ids: StorageFolderId[];
  /** Display name of the state folder, which differs per product (~/.cortex-ai-sessions, ~/.cortex-ai-sessions-w3i). */
  stateName?: string;
}

/** The folders that exist on this computer (Claude/Codex only when installed), in display order. */
export async function listStorageFolders(): Promise<StorageFolderList> {
  try {
    const listed = await bridge()?.folders?.() as { ids?: unknown; stateName?: unknown } | undefined;
    if (!listed || !Array.isArray(listed.ids)) return { ids: canRevealStorage() ? ['cortex'] : [] };
    const ids = listed.ids as unknown[];
    return {
      ids: STORAGE_FOLDER_IDS.filter((id) => ids.includes(id)),
      stateName: typeof listed.stateName === 'string' && listed.stateName.length <= 120 ? listed.stateName : undefined,
    };
  } catch { return { ids: [] }; }
}

export async function revealStorage(target: StorageFolderId = 'cortex'): Promise<boolean> {
  try { return (await bridge()?.reveal?.(target)) === true; } catch { return false; }
}

export async function clearCacheAndRestart(options: StorageClearOptions): Promise<StorageClearResult> {
  try { return (await bridge()?.clearCacheAndRestart?.(options)) ?? { ok: false, reason: 'unavailable' }; }
  catch { return { ok: false, reason: 'failed' }; }
}
