import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { InstalledAppOrigin } from '../types';
import type { LocalRuntimePreflightCheck, LocalRuntimeSourceInspection, NativeSourceManifest } from './types';
import { CORTEX_NATIVE_BUILD_SCRIPT, CORTEX_NATIVE_PACKAGE_MANAGER, CORTEX_NATIVE_RUN_SCRIPT, inspectNativePackageContract } from './package-contract';

export const TAURI_RECIPE = Object.freeze({
  id: 'cortex-tauri-v1' as const,
  version: '1.2.0',
  tauriMajor: 2,
  rustToolchain: '1.92.0',
  packageManager: CORTEX_NATIVE_PACKAGE_MANAGER,
  buildScript: CORTEX_NATIVE_BUILD_SCRIPT,
  runScript: CORTEX_NATIVE_RUN_SCRIPT,
  frontendDist: '../dist',
});

function sourceText(source: NativeSourceManifest, relative: string, maximum = 2 * 1024 * 1024): string | null {
  const expected = source.files.find((file) => file.path === relative);
  if (!expected || expected.size > maximum) return null;
  const file = path.join(source.projectRoot, ...relative.split('/'));
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size !== expected.size) return null;
  const bytes = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== expected.sha256) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
}

function dependencyMap(packageJson: Record<string, unknown> | null): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const value = packageJson?.[field];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    for (const [name, version] of Object.entries(value)) if (typeof version === 'string') result[name] = version;
  }
  return result;
}

function scriptNames(packageJson: Record<string, unknown> | null): { scripts: string[]; lifecycle: string[] } {
  const value = packageJson?.scripts;
  const scripts = value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value).flatMap(([name, command]) => typeof command === 'string' ? [name] : []).sort() : [];
  return { scripts, lifecycle: ['preinstall', 'install', 'postinstall', 'prepare'].filter((name) => scripts.includes(name)) };
}

function cargoHasTauriV2(cargo: string): boolean {
  return /(?:^|\n)\s*tauri\s*=\s*(?:"2(?:\.|"|$)|\{[^}\n]*\bversion\s*=\s*"2(?:\.|"|$))/m.test(cargo)
    || (process.platform === 'win32' && /(?:^|\n)\s*tauri\s*=\s*(?:"=2\.\d+\.\d+"|\{[^}\n]*\bversion\s*=\s*"=2\.\d+\.\d+")/m.test(cargo));
}

function cargoPlugins(cargo: string): string[] {
  return [...cargo.matchAll(/(?:^|\n)\s*(tauri-plugin-[A-Za-z0-9_-]+)\s*=/g)].map((match) => match[1]).sort();
}

function safeRelative(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.includes('\\') || path.posix.isAbsolute(value)) return false;
  const normalized = path.posix.normalize(value);
  return normalized === value && normalized !== '..' && !normalized.startsWith('../');
}

function safeFrontendDist(source: NativeSourceManifest, value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.includes('\\') || path.posix.isAbsolute(value)) return false;
  const normalized = path.posix.normalize(value);
  if (normalized !== value) return false;
  const resolved = path.resolve(source.projectRoot, 'src-tauri', ...normalized.split('/'));
  const relative = path.relative(source.projectRoot, resolved);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function inspectTauriSource(source: NativeSourceManifest, origin: InstalledAppOrigin): LocalRuntimeSourceInspection {
  const checks: LocalRuntimePreflightCheck[] = [];
  const required = (id: string, ok: boolean, label: string, pass: string, fail: string) => {
    checks.push({ id, state: ok ? 'pass' : 'fail', label, detail: ok ? pass : fail });
  };
  const files = new Set(source.files.map((file) => file.path));
  const configText = sourceText(source, 'src-tauri/tauri.conf.json');
  let config: Record<string, unknown> | null = null;
  try {
    const parsed = configText ? JSON.parse(configText) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) config = parsed;
  } catch { /* reported below */ }
  const cargo = sourceText(source, 'src-tauri/Cargo.toml') || '';
  const cargoLock = files.has('src-tauri/Cargo.lock') || files.has('Cargo.lock');
  const bunLock = files.has('bun.lock');
  const dependencies = dependencyMap(source.packageJson);
  const cli = dependencies['@tauri-apps/cli'] || '';
  const exactCli = /^2\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cli);
  const identifier = config?.identifier;
  const buildConfig = config?.build as Record<string, unknown> | undefined;
  const frontendDist = buildConfig?.frontendDist;
  const buildHooks = ['beforeBuildCommand', 'beforeBundleCommand', 'beforeDevCommand']
    .filter((key) => {
      const value = buildConfig?.[key];
      return value !== undefined && value !== null && value !== '';
    });
  const capabilities = source.files.filter((file) => /^src-tauri\/capabilities\/[^/]+\.json$/.test(file.path));
  const capabilitiesValid = capabilities.every((file) => {
    const text = sourceText(source, file.path, 256 * 1024);
    try { const value = text ? JSON.parse(text) : null; return !!value && typeof value === 'object' && !Array.isArray(value); } catch { return false; }
  });
  const externalBin = (config?.bundle as Record<string, unknown> | undefined)?.externalBin;
  const sidecars = Array.isArray(externalBin) ? externalBin.filter(safeRelative) : [];
  const sidecarsValid = externalBin === undefined || (Array.isArray(externalBin) && sidecars.length === externalBin.length);
  const plugins = cargoPlugins(cargo);
  const scriptInfo = scriptNames(source.packageJson);
  const contract = inspectNativePackageContract(source);

  required('authored', origin === 'authored', 'Authored native source',
    'The provider transcript proves this Tauri source was authored locally.',
    'Downloaded or link-only source cannot execute a native build.');
  required('config', !!config, 'Tauri v2 configuration',
    'src-tauri/tauri.conf.json is valid JSON and hash-bound.',
    'A valid src-tauri/tauri.conf.json is required.');
  required('identity', typeof identifier === 'string' && /^[A-Za-z0-9][A-Za-z0-9.-]{2,239}$/.test(identifier), 'Tauri bundle identity',
    'The source declares a bounded bundle identifier; local install derives the final identity from the Installed App UUID.',
    'tauri.conf.json requires a bounded identifier.');
  required('frontend', safeFrontendDist(source, frontendDist) && frontendDist === TAURI_RECIPE.frontendDist, 'Standard frontend distribution root',
    `${TAURI_RECIPE.frontendDist} maps the adapter-owned build output to project-root dist/.`,
    `build.frontendDist must be exactly ${TAURI_RECIPE.frontendDist}.`);
  required('cargo', !!cargo && cargoHasTauriV2(cargo), 'Tauri v2 Cargo crate',
    'Cargo.toml declares the Tauri v2 crate.',
    'src-tauri/Cargo.toml must declare an exact Tauri v2 dependency.');
  required('cargo-lock', cargoLock, 'Cargo lockfile present',
    'Cargo.lock is hash-bound for frozen Rust dependency resolution.',
    'Tauri local runtime requires Cargo.lock.');
  required('frontend-lock', !!source.packageJson && bunLock, 'Frontend package and lockfile',
    'package.json and bun.lock are hash-bound for the frontend build.',
    'Tauri local runtime requires package.json plus bun.lock.');
  required('cli', exactCli, 'Exact Tauri CLI',
    `@tauri-apps/cli ${cli} is exact and compatible with the v2 adapter.`,
    '@tauri-apps/cli must use an exact 2.x.y version.');
  required('capabilities', capabilitiesValid, 'Tauri capability files',
    `${capabilities.length} capability file(s) are valid JSON and hash-bound.`,
    'Every src-tauri/capabilities/*.json file must be valid JSON.');
  required('sidecars', sidecarsValid, 'Tauri sidecar declarations',
    `${sidecars.length} relative external binary declaration(s) were inventoried.`,
    'bundle.externalBin may contain only normalized relative paths.');
  required('build-hooks', buildHooks.length === 0, 'Adapter-owned build commands',
    'No project-controlled Tauri build/dev hook will execute.',
    `Tauri build/dev hooks are not allowed in the local adapter: ${buildHooks.join(', ')}.`);
  checks.push(...contract.checks);

  return {
    runtime: 'tauri', adapterId: TAURI_RECIPE.id, adapterVersion: TAURI_RECIPE.version,
    sourceHash: source.sourceHash, fileCount: source.fileCount, totalBytes: source.totalBytes,
    excludedCount: source.excludedCount,
    lockfiles: [...(cargoLock ? ['Cargo.lock'] : []), ...(bunLock ? ['bun.lock'] : [])],
    packageManager: contract.packageManager,
    commands: { build: `bun run ${CORTEX_NATIVE_BUILD_SCRIPT}`, run: `bun run ${CORTEX_NATIVE_RUN_SCRIPT}` },
    scripts: scriptInfo.scripts,
    lifecycleScripts: scriptInfo.lifecycle,
    nativeDependencies: [...plugins, ...sidecars.map((item) => `sidecar:${item}`)],
    trustClass: origin,
    buildEligible: checks.every((check) => check.state !== 'fail') && scriptInfo.lifecycle.length === 0,
    checks: [
      ...checks,
      {
        id: 'lifecycle', state: scriptInfo.lifecycle.length ? 'fail' : 'pass', label: 'Frontend dependency lifecycle scripts',
        detail: scriptInfo.lifecycle.length ? `Lifecycle scripts require review: ${scriptInfo.lifecycle.join(', ')}.` : 'No dependency lifecycle script is declared by this package.',
      },
    ],
  };
}
