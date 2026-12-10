import os from 'node:os';
import path from 'node:path';

/** `CORTEX_DATA_DIR` or W3I's `~/.cortex-ai-sessions-w3i`; never Cortex's state. Evaluated lazily so tests can redirect it. */
export function dataDir(): string {
  return process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i');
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
  const candidates = [path.join(dataDir(), 'voice-stt')];
  if (process.platform === 'darwin') candidates.push(path.join(home, 'Library', 'Application Support', 'W3I', 'voice-stt'));
  else if (process.platform === 'win32' && process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'W3I', 'voice-stt'));
  else candidates.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'W3I', 'voice-stt'));
  return candidates;
}
