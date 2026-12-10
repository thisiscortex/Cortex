import path from 'node:path';
import type { InstalledAppOrigin } from '../types';
import type { LocalRuntimePreflightCheck, LocalRuntimeSourceInspection, NativeSourceManifest } from './types';
import { CORTEX_NATIVE_BUILD_SCRIPT, CORTEX_NATIVE_PACKAGE_MANAGER, CORTEX_NATIVE_RUN_SCRIPT, inspectNativePackageContract } from './package-contract';

export const ELECTRON_RECIPE = Object.freeze({
  id: 'cortex-electron-v1' as const,
  version: '1.3.0',
  electronMajor: 45,
  packageManager: CORTEX_NATIVE_PACKAGE_MANAGER,
  buildScript: CORTEX_NATIVE_BUILD_SCRIPT,
  runScript: CORTEX_NATIVE_RUN_SCRIPT,
  mainEntry: 'electron/main.cjs',
});

function dependencyMap(packageJson: Record<string, unknown> | null): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const value = packageJson?.[field];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [name, version] of Object.entries(value)) if (typeof version === 'string') result[name] = version;
  }
  return result;
}

function scripts(packageJson: Record<string, unknown> | null): Record<string, string> {
  const value = packageJson?.scripts;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, command]) => typeof command === 'string' ? [[name, command]] : []));
}

function normalizedMain(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 512 || value.includes('\\') || path.posix.isAbsolute(value)) return null;
  const normalized = path.posix.normalize(value.trim().replace(/^\.\//, ''));
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || !/\.(?:c?js|mjs)$/i.test(normalized)) return null;
  return normalized;
}

export function inspectElectronSource(source: NativeSourceManifest, origin: InstalledAppOrigin): LocalRuntimeSourceInspection {
  const checks: LocalRuntimePreflightCheck[] = [];
  const required = (id: string, ok: boolean, label: string, pass: string, fail: string) => {
    checks.push({ id, state: ok ? 'pass' : 'fail', label, detail: ok ? pass : fail });
  };
  const files = new Set(source.files.map((file) => file.path));
  const dependencies = dependencyMap(source.packageJson);
  const scriptMap = scripts(source.packageJson);
  const scriptNames = Object.keys(scriptMap).sort();
  const lifecycleScripts = ['preinstall', 'install', 'postinstall', 'prepare'].filter((name) => name in scriptMap);
  const lockfiles = ['bun.lock'].filter((name) => files.has(name));
  const electronVersion = dependencies.electron || '';
  const exactElectron = /^(\d+)\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.exec(electronVersion);
  const main = normalizedMain(source.packageJson?.main);
  const contract = inspectNativePackageContract(source);
  const nativeDependencies = Object.keys(dependencies).filter((name) => (
    /(?:node-gyp|node-pre-gyp|prebuild|bindings|ffi|sqlite|sharp|canvas|serialport|usb)/i.test(name)
  )).sort();

  required('authored', origin === 'authored', 'Authored native source',
    'The provider transcript proves this source was authored locally.',
    'Downloaded or link-only source cannot execute a native build.');
  required('package', !!source.packageJson, 'Electron package metadata',
    'package.json is valid and included in the source hash.',
    'A valid package.json is required.');
  required('lockfile', lockfiles.length === 1, 'Bun lockfile present',
    'bun.lock is hash-bound here; frozen consistency is validated during dependency preparation.',
    'Electron local runtime requires bun.lock; no mutable dependency resolution is allowed.');
  required('electron-version', !!exactElectron && Number(exactElectron[1]) === ELECTRON_RECIPE.electronMajor,
    `Electron ${ELECTRON_RECIPE.electronMajor} adapter`,
    `Electron ${electronVersion} exactly matches the active adapter major.`,
    `Use an exact Electron ${ELECTRON_RECIPE.electronMajor}.x.y version; ranges and other majors are refused.`);
  required('main-entry', main === ELECTRON_RECIPE.mainEntry && files.has(ELECTRON_RECIPE.mainEntry), 'Standard Electron main process',
    `${ELECTRON_RECIPE.mainEntry} is present and hash-bound.`,
    `package.json#main must be ${ELECTRON_RECIPE.mainEntry}.`);
  checks.push(...contract.checks);
  checks.push({
    id: 'scripts',
    state: lifecycleScripts.length ? 'warning' : 'pass',
    label: 'Dependency lifecycle scripts',
    detail: lifecycleScripts.length
      ? `Review before native consent: ${lifecycleScripts.join(', ')}.`
      : 'No dependency lifecycle script is declared by this package.',
  });
  checks.push({
    id: 'source-bounds', state: 'pass', label: 'Bounded source manifest',
    detail: `${source.fileCount} files and ${source.totalBytes} bytes are hash-bound; ${source.excludedCount} generated/dependency paths were excluded.`,
  });

  return {
    runtime: 'electron',
    adapterId: ELECTRON_RECIPE.id,
    adapterVersion: ELECTRON_RECIPE.version,
    sourceHash: source.sourceHash,
    fileCount: source.fileCount,
    totalBytes: source.totalBytes,
    excludedCount: source.excludedCount,
    lockfiles,
    packageManager: contract.packageManager,
    commands: { build: `bun run ${CORTEX_NATIVE_BUILD_SCRIPT}`, run: `bun run ${CORTEX_NATIVE_RUN_SCRIPT}` },
    scripts: scriptNames,
    lifecycleScripts,
    nativeDependencies,
    trustClass: origin,
    buildEligible: checks.every((check) => check.state !== 'fail'),
    checks,
  };
}
