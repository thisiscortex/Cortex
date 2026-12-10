import { findExistingUvBin } from './paths';

export const KIMI_INSTALL_SH_URL = 'https://code.kimi.com/install.sh';
export const KIMI_INSTALL_PS1_URL = 'https://code.kimi.com/install.ps1';

export interface KimiCliCommand {
  command: string;
  args: string[];
}

export function kimiCliInstallCommand(platform = process.platform): KimiCliCommand {
  if (platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Invoke-RestMethod ${KIMI_INSTALL_PS1_URL} | Invoke-Expression`,
      ],
    };
  }
  return {
    command: '/bin/bash',
    args: [
      '-lc',
      `set -o pipefail; curl --proto '=https' --tlsv1.2 -LsSf ${KIMI_INSTALL_SH_URL} | bash`,
    ],
  };
}

export function kimiCliUpdateCommand(
  platform = process.platform,
  uvBin = findExistingUvBin(),
): KimiCliCommand {
  if (!uvBin) return kimiCliInstallCommand(platform);
  return {
    command: uvBin,
    args: ['tool', 'upgrade', 'kimi-cli', '--no-cache'],
  };
}
