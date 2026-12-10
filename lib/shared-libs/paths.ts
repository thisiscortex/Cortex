import os from 'node:os';
import path from 'node:path';

/** `CORTEX_DATA_DIR` or `~/.cortex-ai-sessions` (the same rule as lib/appstore/uv-runtime.ts). Evaluated lazily so tests can redirect it. */
export function dataDir(): string {
  return process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions');
}

export function sharedLibsRoot(): string { return path.join(dataDir(), 'shared-libs'); }
/** Content-addressed canonical files; every shared path is a hardlink to one of these. */
export function sharedLibsStoreDir(): string { return path.join(sharedLibsRoot(), 'store'); }
/** The one uv cache every Cortex-launched uv uses, so wheels are unpacked once and hardlinked into venvs. */
export function sharedUvCacheDir(): string { return path.join(sharedLibsRoot(), 'uv-cache'); }
export function sharedLibsLockFile(): string { return path.join(sharedLibsRoot(), '.locks', 'dedupe.lock'); }

export function voiceSttRoots(): string[] {
  const configured = process.env.CORTEX_VOICE_STT_DIR?.trim();
  if (configured && path.isAbsolute(configured)) return [configured];
  const home = os.homedir();
  const candidates = [path.join(home, '.cortex-ai-sessions', 'voice-stt')];
  if (process.platform === 'darwin') candidates.push(path.join(home, 'Library', 'Application Support', 'Cortex', 'voice-stt'));
  else if (process.platform === 'win32' && process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'Cortex', 'voice-stt'));
  else candidates.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Cortex', 'voice-stt'));
  return candidates;
}
