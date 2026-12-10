import path from 'node:path';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import {
  FOLDER_ACCESS_DENIED_CODE,
  folderAccessSettingsPane,
  isOperationNotPermittedText,
  type ProtectedFolderArea,
} from './area';
import { checkFolderAccess, type FolderAccessDeps, type FolderAccessResult } from './check';

const AREA_LABEL: Readonly<Record<ProtectedFolderArea, string>> = {
  desktop: 'your Desktop folder',
  documents: 'your Documents folder',
  downloads: 'your Downloads folder',
  icloud: 'iCloud Drive',
  'cloud-storage': 'a cloud storage folder',
  volume: 'an external or network volume',
};

const TOGGLE_LABEL: Readonly<Record<ProtectedFolderArea, string>> = {
  desktop: 'Desktop Folder',
  documents: 'Documents Folder',
  downloads: 'Downloads Folder',
  icloud: 'iCloud Drive',
  'cloud-storage': 'Full Disk Access',
  volume: 'Full Disk Access',
};

export interface FolderAccessDeniedPayload {
  error: string;
  code: typeof FOLDER_ACCESS_DENIED_CODE;
  folderAccess: { path: string; area: ProtectedFolderArea };
}

/**
 * The plain-English error for a blocked session folder. The renderer shows its
 * own localized card for this code; this text is the fallback (logs, older
 * clients, other surfaces) and must stand on its own.
 */
export function folderAccessDeniedPayload(
  result: Pick<FolderAccessResult, 'path'> & { area: ProtectedFolderArea },
  appName: string = ACTIVE_PRODUCT_PROFILE.productName,
): FolderAccessDeniedPayload {
  const folder = path.basename(result.path) || result.path;
  const where = folderAccessSettingsPane(result.area) === 'full-disk-access'
    ? `Full Disk Access, turn on ${appName}`
    : `Files and Folders, open ${appName} and turn on ${TOGGLE_LABEL[result.area]}`;
  return {
    error: `macOS is blocking ${appName} from reading the session folder "${folder}" in ${AREA_LABEL[result.area]}. `
      + `Open System Settings → Privacy & Security → ${where}, then send again.`,
    code: FOLDER_ACCESS_DENIED_CODE,
    folderAccess: { path: result.path, area: result.area },
  };
}

/** Preflight for a send: the payload to return when macOS blocks the folder, else null. */
export async function folderAccessSendBlock(
  cwd: string | null | undefined,
  deps?: Partial<FolderAccessDeps>,
): Promise<FolderAccessDeniedPayload | null> {
  const result = await checkFolderAccess(cwd, { deps });
  return result.status === 'denied' && result.area ? folderAccessDeniedPayload({ path: result.path, area: result.area }) : null;
}

/**
 * A CLI that already failed with a bare EPERM (access revoked mid-session, or a
 * read the preflight could not foresee): re-check the folder and, if macOS is
 * the cause, return the actionable payload instead of "os error 1".
 */
export async function folderAccessFailure(
  error: unknown,
  cwd: string | null | undefined,
  deps?: Partial<FolderAccessDeps>,
): Promise<FolderAccessDeniedPayload | null> {
  const message = (error as { message?: unknown } | null)?.message;
  const code = (error as { code?: unknown } | null)?.code;
  if (!cwd || (!isOperationNotPermittedText(message) && code !== 'EPERM')) return null;
  // checkFolderAccess probes only protected areas (after resolving symlinks).
  return folderAccessSendBlock(cwd, deps);
}
