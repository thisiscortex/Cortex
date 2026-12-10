// Where an app made from a conversation lives: <session folder>/mini-apps/<slug>/.
// Such an app belongs to the conversation that made it, not to the whole folder.

export const SESSION_APPS_DIR = 'mini-apps';

/**
 * The folder an app a session wrote is remembered by: its own folder when it was
 * made from the conversation, else the session's folder.
 */
export function sessionAppFolder(cwd: string, entry: string): string {
  const root = cwd.replace(/[\\/]+$/, '');
  const parts = entry.slice(root.length + 1).split(/[\\/]/);
  return parts.length === 3 && parts[0] === SESSION_APPS_DIR ? entry.slice(0, entry.length - parts[2].length - 1) : root;
}

/** The session folder an app was made in, or null when it is not a conversation-made app. */
export function sessionAppParent(appPath: string): string | null {
  const parts = appPath.replace(/\\/g, '/').replace(/\/+$/, '').split('/');
  return parts.length > 2 && parts[parts.length - 2] === SESSION_APPS_DIR ? parts.slice(0, -2).join('/') : null;
}

/**
 * The app a session folder stands for when none lives in the folder itself: the
 * most recently changed one made from a conversation there. The caller says
 * which folder, since a sidebar project may only be known by its slug.
 */
export function newestSessionApp<T extends { path: string; updatedAt: string }>(apps: readonly T[], isFolder: (folder: string) => boolean): T | null {
  return apps
    .filter((app) => { const parent = sessionAppParent(app.path); return parent !== null && isFolder(parent); })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

/**
 * Whether a folder exists only to hold one app, so deleting the app may remove
 * it: a project under Builder's mini apps root, or a `mini-apps/<name>-<4 hex>`
 * folder the toolbar named. Any other folder is the user's own and is kept.
 */
export function isAppOwnedFolder(folder: string, builderRoot: string): boolean {
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const target = normalize(folder);
  const root = `${normalize(builderRoot)}/`;
  if (target.startsWith(root)) return !target.slice(root.length).includes('/');
  return sessionAppParent(target) !== null && /-[a-z0-9]{4}$/.test(target);
}
