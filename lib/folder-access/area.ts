/**
 * macOS privacy (TCC) areas a session folder can sit in. Pure and path-only, so
 * the renderer and the server classify a folder the same way.
 *
 * Grants are per app: Cortex and W3I share session folders through the
 * provider stores, but each app needs its own permission for these areas.
 */
export type ProtectedFolderArea =
  | 'desktop'
  | 'documents'
  | 'downloads'
  | 'icloud'
  | 'cloud-storage'
  | 'volume';

/** Stream/JSON error code for a session folder macOS will not let this app read. */
export const FOLDER_ACCESS_DENIED_CODE = 'folder_access_denied';

/** Which System Settings pane grants access to an area. */
export type FolderAccessSettingsPane = 'files-and-folders' | 'full-disk-access';

const HOME_AREAS: ReadonlyArray<readonly [string, ProtectedFolderArea]> = [
  ['desktop', 'desktop'],
  ['documents', 'documents'],
  ['downloads', 'downloads'],
  ['library/mobile documents', 'icloud'],
  ['library/cloudstorage', 'cloud-storage'],
];

const SETTINGS_PANE: Readonly<Record<ProtectedFolderArea, FolderAccessSettingsPane>> = {
  desktop: 'files-and-folders',
  documents: 'files-and-folders',
  downloads: 'files-and-folders',
  // iCloud Drive and removable/network volumes also have Files and Folders
  // toggles, but only once macOS has asked; Full Disk Access always applies.
  icloud: 'full-disk-access',
  'cloud-storage': 'full-disk-access',
  volume: 'full-disk-access',
};

function normalize(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase();
}

function within(child: string, root: string): string | null {
  if (child === root) return '';
  return child.startsWith(`${root}/`) ? child.slice(root.length + 1) : null;
}

/**
 * The protected area that contains `cwd`, or null when macOS does not gate it.
 * `home` is optional: without it (renderer), any `/Users/<name>/` home counts.
 * APFS is case-insensitive by default, so the comparison is too.
 */
export function protectedFolderArea(cwd: string | null | undefined, home?: string): ProtectedFolderArea | null {
  if (typeof cwd !== 'string' || !cwd.startsWith('/')) return null;
  const target = normalize(cwd);
  if (/^\/volumes\/[^/]+/.test(target)) return 'volume';
  const homeRoot = home ? normalize(home) : null;
  const relative = homeRoot
    ? within(target, homeRoot)
    : target.match(/^\/users\/[^/]+\/(.*)$/)?.[1] ?? null;
  if (relative === null) return null;
  for (const [prefix, area] of HOME_AREAS) {
    if (within(relative, prefix) !== null) return area;
  }
  return null;
}

export function folderAccessSettingsPane(area: ProtectedFolderArea): FolderAccessSettingsPane {
  return SETTINGS_PANE[area];
}

/** A send the server refused (or a turn that failed) because macOS blocks the folder. */
export function isFolderAccessDeniedError(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as { code?: unknown }).code === FOLDER_ACCESS_DENIED_CODE;
}

const OPERATION_NOT_PERMITTED =/\bEPERM\b|operation not permitted|os error 1\b/i;

/** True for the bare EPERM a CLI reports when macOS blocks a folder read. */
export function isOperationNotPermittedText(text: unknown): boolean {
  return typeof text === 'string' && OPERATION_NOT_PERMITTED.test(text);
}
