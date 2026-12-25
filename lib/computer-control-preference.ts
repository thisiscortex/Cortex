import fs from 'fs';
import path from 'path';
import { COMPUTER_CONTROL_STOP_FILE } from './paths';
import type { ComputerBackend } from './computer-backend';
import { loadSettings, saveSettings } from './settings';

/**
 * Turning Computer control off stops the session it was turned off in. The
 * choice is app-wide, so turning it back on anywhere must lift all of those.
 */
export function clearToggleOffStopFiles(baseFile = COMPUTER_CONTROL_STOP_FILE): void {
  const directory = path.dirname(baseFile);
  const prefix = `${path.basename(baseFile)}.`;
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    try {
      const file = path.join(directory, name);
      const { reason } = JSON.parse(fs.readFileSync(file, 'utf8')) as { reason?: string };
      // Any other stop (the user hit Stop) stays with its own session.
      if (reason === 'toggle off' || reason === 'settings rollback') fs.unlinkSync(file);
    } catch { /* Already gone or not ours. */ }
  }
}

export function setComputerControlPreference(enabled: boolean): void {
  const settings = loadSettings();
  if (settings.computerControl !== enabled) saveSettings({ ...settings, computerControl: enabled });
  if (enabled) clearToggleOffStopFiles();
}

export function setComputerBackendPreference(backend: ComputerBackend | undefined): void {
  const settings = loadSettings();
  if (settings.computerBackend !== backend) saveSettings({ ...settings, computerBackend: backend });
}
