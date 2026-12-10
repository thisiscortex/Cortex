// The icon of a released mini app. Builder draws it with the same renderer as the
// app Cortex installs locally (electron/installed-app-icon.js) and commits it to
// the app's folder, so the DMG and the Windows installer do not ship Electron's
// default icon. An app that has its own build/icon.* keeps it (see the template).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderMacIconPngs } from '../../../electron/installed-app-icon';
import type { MiniAppKitInput } from './kit';

export const MINI_APP_ICON_FILE = 'cortex-icon.png';

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'A';
}

/** Writes the icon file when it differs. Returns whether it changed. */
export async function writeMiniAppIcon(dir: string, input: Pick<MiniAppKitInput, 'productName' | 'icon'>): Promise<boolean> {
  // Releases are synced from a Mac; elsewhere the committed icon is left as it is.
  if (process.platform !== 'darwin') return false;
  const target = path.join(dir, MINI_APP_ICON_FILE);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error(`Builder will not write through a symbolic link: ${MINI_APP_ICON_FILE}`);
  // An app no longer installed has no chosen icon: what was committed stays.
  if (stat && !input.icon) return false;
  const icon = input.icon ?? { background: '#6d5dfc', accent: '#ffffff', glyph: initials(input.productName), symbol: 'letters' };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-icon-'));
  try {
    const drawn = path.join(scratch, MINI_APP_ICON_FILE);
    await renderMacIconPngs(icon, [{ file: drawn, size: 1024 }]);
    const bytes = fs.readFileSync(drawn);
    if (stat && fs.readFileSync(target).equals(bytes)) return false;
    fs.writeFileSync(target, bytes);
    return true;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
