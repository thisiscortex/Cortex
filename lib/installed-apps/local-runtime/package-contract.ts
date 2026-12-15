import fs from 'node:fs';
import path from 'node:path';
import { InstalledAppError } from '../errors';
import type { LocalRuntimePreflightCheck, NativeSourceManifest } from './types';

export const CORTEX_NATIVE_BUN_VERSION = '1.3.14';
export const CORTEX_NATIVE_PACKAGE_MANAGER = `bun@${CORTEX_NATIVE_BUN_VERSION}`;
export const CORTEX_NATIVE_BUILD_SCRIPT = 'cortex:build';
export const CORTEX_NATIVE_RUN_SCRIPT = 'cortex:run';
export const CORTEX_NATIVE_BUILD_OUTPUT = 'dist';

const FOREIGN_LOCKFILES = ['bun.lockb', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock'] as const;
const FOREIGN_PACKAGE_MANAGER = /(?:^|[;&|()\s])(?:npm|npx|pnpm|yarn)(?=\s|$)/i;

export interface NativePackageContract {
  packageManager: string;
  buildScript: string;
  runScript: string;
  foreignLockfiles: string[];
  checks: LocalRuntimePreflightCheck[];
}

function scriptMap(packageJson: Record<string, unknown> | null): Record<string, string> {
  const value = packageJson?.scripts;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, command]) => {
    if (typeof command !== 'string') return [];
    const normalized = command.trim();
    return normalized && normalized.length <= 4096 && !normalized.includes('\0') && !/[\r\n]/.test(normalized)
      ? [[name, normalized]]
      : [];
  }));
}

export function inspectNativePackageContract(source: NativeSourceManifest): NativePackageContract {
  const files = new Set(source.files.map((file) => file.path));
  const packageManager = typeof source.packageJson?.packageManager === 'string' ? source.packageJson.packageManager.trim() : '';
  const scripts = scriptMap(source.packageJson);
  const buildScript = scripts[CORTEX_NATIVE_BUILD_SCRIPT] || '';
  const runScript = scripts[CORTEX_NATIVE_RUN_SCRIPT] || '';
  const foreignLockfiles = FOREIGN_LOCKFILES.filter((file) => files.has(file));
  const checks: LocalRuntimePreflightCheck[] = [
    {
      id: 'standard-entry',
      state: source.entry === 'index.html' ? 'pass' : 'fail',
      label: 'Standard Mini App entry',
      detail: source.entry === 'index.html'
        ? 'index.html is the root install and runtime entry.'
        : 'Native Mini Apps must keep the transcript-proven entry at project-root index.html.',
    },
    {
      id: 'package-manager',
      state: packageManager === CORTEX_NATIVE_PACKAGE_MANAGER ? 'pass' : 'fail',
      label: 'Cortex Bun package manager',
      detail: packageManager === CORTEX_NATIVE_PACKAGE_MANAGER
        ? `${CORTEX_NATIVE_PACKAGE_MANAGER} is the single package manager for this native Mini App.`
        : `package.json#packageManager must be exactly ${CORTEX_NATIVE_PACKAGE_MANAGER}.`,
    },
    {
      id: 'single-lockfile',
      state: files.has('bun.lock') && foreignLockfiles.length === 0 ? 'pass' : 'fail',
      label: 'Single Bun lockfile',
      detail: files.has('bun.lock') && foreignLockfiles.length === 0
        ? 'bun.lock is the only JavaScript dependency lockfile.'
        : `Keep bun.lock and remove every npm/pnpm/yarn/legacy Bun lockfile${foreignLockfiles.length ? `: ${foreignLockfiles.join(', ')}` : '.'}`,
    },
    {
      id: 'cortex-build-script',
      state: buildScript && !FOREIGN_PACKAGE_MANAGER.test(buildScript) ? 'pass' : 'fail',
      label: 'Standard Cortex build entry',
      detail: buildScript && !FOREIGN_PACKAGE_MANAGER.test(buildScript)
        ? `Cortex will execute bun run ${CORTEX_NATIVE_BUILD_SCRIPT}; the project command is hash-bound.`
        : `package.json#scripts.${CORTEX_NATIVE_BUILD_SCRIPT} is required and cannot invoke npm, npx, pnpm or yarn.`,
    },
    {
      id: 'cortex-run-script',
      state: runScript && !FOREIGN_PACKAGE_MANAGER.test(runScript) ? 'pass' : 'fail',
      label: 'Standard Cortex run entry',
      detail: runScript && !FOREIGN_PACKAGE_MANAGER.test(runScript)
        ? `Cortex will execute bun run ${CORTEX_NATIVE_RUN_SCRIPT}; the project command is hash-bound.`
        : `package.json#scripts.${CORTEX_NATIVE_RUN_SCRIPT} is required and cannot invoke npm, npx, pnpm or yarn.`,
    },
  ];
  return { packageManager, buildScript, runScript, foreignLockfiles: [...foreignLockfiles], checks };
}

/**
 * The real Bun binary behind a PATH entry. Package managers such as Homebrew and
 * npm put a symlink there, while the native builders only launch a regular file.
 * A link to anything not named `bun` (a version-manager shim that reads its own
 * name) is skipped: launching its target would run a different program.
 */
function bunBinary(candidate: string): string | null {
  try {
    const resolved = fs.lstatSync(candidate).isSymbolicLink() ? fs.realpathSync(candidate) : candidate;
    return /^bun(?:\.exe)?$/i.test(path.basename(resolved)) && fs.lstatSync(resolved).isFile() ? resolved : null;
  } catch { return null; }
}

export function resolveCortexBunExecutable(environment: NodeJS.ProcessEnv = process.env): string {
  const suffixes = process.platform === 'win32'
    ? String(environment.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)
    : [''];
  for (const directory of String(environment.PATH || '').split(path.delimiter)) {
    if (!directory) continue;
    // Resolve relative PATH entries before joining the dynamic filename so
    // Next does not trace a checkout-wide wildcard for the Bun executable.
    const absoluteDirectory = path.resolve(directory);
    for (const suffix of suffixes) {
      const found = bunBinary(path.join(absoluteDirectory, `bun${suffix.toLowerCase()}`))
        ?? bunBinary(path.join(absoluteDirectory, `bun${suffix}`));
      if (found) return found;
    }
  }
  throw new InstalledAppError(
    `Cortex requires ${CORTEX_NATIVE_PACKAGE_MANAGER}, but its Bun executable is unavailable. Install that version and make sure \u201cbun\u201d is on your PATH.`,
    'installed_app_bun_unavailable',
    409,
  );
}
