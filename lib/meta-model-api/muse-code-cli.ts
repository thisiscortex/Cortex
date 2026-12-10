import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The vendor install location is also searched without a login-shell PATH. */
export function museInstallDirectory(platform = process.platform): string {
  const home = process.env.HOME || os.homedir();
  return platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'muse')
    : path.join(home, '.local', 'bin');
}

function executable(file: string): boolean {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && (process.platform === 'win32' || (stat.mode & 0o111) !== 0);
  } catch { return false; }
}

/** Windows' official shim is .cmd; MSP needs the native binary it selects. */
export function museWindowsNativeBinary(directory: string): string | null {
  try {
    const version = fs.readFileSync(path.join(directory, '.muse-version'), 'utf8').trim();
    if (!/^[0-9]+\.[0-9]+\.[0-9]+-R[0-9]+(?:\.[0-9]+)?$/.test(version)) return null;
    const binary = path.join(directory, `muse-bin-${version}.exe`);
    return fs.statSync(binary).isFile() ? binary : null;
  } catch { return null; }
}

/** Host-owned resolution only. An explicit override never falls back. */
export function findMuseCodeBin(): string | null {
  const override = process.env.MUSE_BIN;
  if (override) return path.isAbsolute(override) && executable(override) ? override : null;
  const directories = [museInstallDirectory(), ...((process.env.PATH || '').split(path.delimiter).filter(Boolean))];
  for (const directory of directories) {
    if (process.platform === 'win32') {
      const native = museWindowsNativeBinary(directory);
      if (native) return native;
    }
    const binary = path.join(directory, process.platform === 'win32' ? 'muse.exe' : 'muse');
    if (executable(binary)) return binary;
  }
  return null;
}

export function museCliInstallCommand(platform = process.platform) {
  const extraEnv = {
    MUSE_INSTALL_DIR: museInstallDirectory(platform),
    MUSE_LAUNCHER_URL: platform === 'win32' ? 'https://api.meta.ai/muse-launcher.ps1' : 'https://api.meta.ai/muse-launcher.sh',
    MUSE_NO_MODIFY_PATH: '1',
  };
  return platform === 'win32'
    ? { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://dev.meta.ai/install.ps1 | iex'], extraEnv }
    : { command: '/bin/bash', args: ['-c', 'set -o pipefail; curl --proto "=https" --tlsv1.2 -fsSL https://dev.meta.ai/install.sh | bash'], extraEnv };
}
