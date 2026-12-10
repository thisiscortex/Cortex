import { execFile } from 'node:child_process';

export type ClaudeCliLoginBrowserMode = 'internal' | 'external';

interface LoginHost {
  platform: string;
  arch: string;
}

function hasAppleSiliconHardware(): Promise<boolean> {
  return new Promise((resolve, reject) => {
    // A Node process under Rosetta reports x64 even on Apple Silicon.
    execFile('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], { timeout: 2000 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.trim() === '1');
    });
  });
}

export async function resolveClaudeCliLoginBrowserMode(
  host: LoginHost = { platform: process.platform, arch: process.arch },
  probeAppleSilicon: () => Promise<boolean> = hasAppleSiliconHardware,
  // Debug override for testing either flow on any machine: internal | external.
  override: string | undefined = process.env.CORTEX_LOGIN_BROWSER,
): Promise<ClaudeCliLoginBrowserMode> {
  if (override === 'internal' || override === 'external') return override;
  // Google rejects sign-in from embedded browsers on Windows.
  if (host.platform === 'win32') return 'external';
  if (host.platform !== 'darwin' || host.arch !== 'x64') return 'internal';
  try {
    if (await probeAppleSilicon()) return 'internal';
  } catch {
    // An unconfirmed x64 Mac uses the external flow rather than embedded auth.
  }
  return 'external';
}

