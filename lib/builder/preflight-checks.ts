// The preflight checks Cortex and mini app releases have in common. Each
// release flow (release.ts, miniapps/sync.ts) builds its own list of checks,
// since what is built and where it is pushed differ, but a check of the Mac, of
// the tools, of the signing setup or of the disk is written once, here.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { BuilderTarget } from './target-types';
import { resolveGit } from '../cortex-develop-source';
import { commandExists } from './process';
import { signingDirectoryShape } from './store';

export type AddCheck = (name: string, ok: boolean, detail: string, advisory?: boolean) => void;

/** True when every file exists and can be executed. */
export function executable(files: string[]): boolean {
  return files.every((file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export function freeDiskKb(dir: string): number {
  // fs.statfsSync is cross-platform (Node >= 18.15 / all modern Bun).
  const stats = fs.statfsSync(dir);
  return (stats.bavail * stats.bsize) / 1024;
}

/** Git, curl and the commands the target's build declares. */
export function addToolChecks(add: AddCheck, target: BuilderTarget): void {
  // commandExists('git')'s bare-name PATH spawn has proven unreliable on Windows
  // inside the Electron/Next dev process; resolveGit()'s explicit path is not.
  add('Git', process.platform === 'win32' ? Boolean(resolveGit()) : commandExists('git'), 'git');
  add('curl', commandExists('curl'), 'curl');
  for (const command of target.preflight.requiredCommands) {
    add(command.label, commandExists(command.command, command.args), command.command, command.severity === 'advisory');
  }
}

/** ditto, tar and unzip are checked as files: ditto has no --version, so running it always fails. */
export function addMacArchiveToolsCheck(add: AddCheck, tools = ['/usr/bin/ditto', '/usr/bin/tar', '/usr/bin/unzip']): void {
  add('macOS archive tools', executable(tools), tools.map((tool) => path.basename(tool)).join(', '));
}

/** The Developer ID certificate in the login Keychain. */
export function addSigningIdentityCheck(add: AddCheck): void {
  let found = false;
  try {
    found = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).includes('Developer ID Application:');
  } catch {
    /* no keychain identity */
  }
  add('Developer ID Application identity', found, found ? 'available in macOS Keychain' : 'not found in macOS Keychain');
}

/** The notary.env + API key folder and notarytool, needed to notarize a signed build. */
export function addNotarizationChecks(add: AddCheck): void {
  const signing = signingDirectoryShape();
  add(
    'Signing and notarization folder',
    signing.configured,
    signing.configured ? String(signing.name) : 'choose notary.env and your API key (.p8), or turn signing off to build unsigned',
  );
  add('Apple notarytool', commandExists('/usr/bin/xcrun', ['--find', 'notarytool']), 'xcrun notarytool');
}

export function addDiskCheck(add: AddCheck, dir: string, minKb: number): void {
  const free = freeDiskKb(dir);
  add('Free disk space', free >= minKb, `${(free / 1024 / 1024).toFixed(1)} GiB available; ${(minKb / 1024 / 1024).toFixed(0)} GiB required`);
}

export function addRequiredFilesChecks(add: AddCheck, dir: string, files: string[]): void {
  for (const file of files) add(file, fs.existsSync(path.join(dir, file)), file);
}
