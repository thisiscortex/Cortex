// The packaging files Cortex Builder generates into a mini app's own folder so it
// can be built into a macOS DMG and a Windows installer (.exe). The result is a
// native Electron project in Cortex's standard layout
// (docs/MINIAPP_NATIVE_LAYOUT.md). Two kinds of file:
//  - scaffolded: the app's own code (shell, build script), written only for a
//    plain HTML app that has none and never overwritten;
//  - managed: the release contract (electron-builder config, Windows workflow,
//    the dist:* scripts), rewritten on every sync from the templates in
//    installer/miniapp-kit/ with validated values.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bundledReleaseFile } from '../process';
import type { InstalledAppIcon } from '../../installed-apps/types';
import { MINIAPP_CLI_SDK_PACKAGE, MINIAPP_CLI_SDK_VENDOR_DIR, miniAppCliSdkSource } from '../../installed-apps/cli-sdk-source';
import { ELECTRON_RECIPE } from '../../installed-apps/local-runtime/electron';
import { TAURI_RECIPE } from '../../installed-apps/local-runtime/tauri';
import { CORTEX_NATIVE_BUILD_SCRIPT, CORTEX_NATIVE_PACKAGE_MANAGER, CORTEX_NATIVE_RUN_SCRIPT } from '../../installed-apps/local-runtime/package-contract';
import { storeSourceFiles } from './store/layout';

/** Pinned like the Electron adapter's recipe: an exact Electron major and an exact builder. */
export const MINI_APP_KIT_ELECTRON = '45.0.0';
export const MINI_APP_KIT_BUILDER = '26.15.2';
export const MINI_APP_KIT_VERSION = 6;
export const MINI_APP_KIT_CONFIG = 'electron-builder.cortex.cjs';
export const MINI_APP_KIT_WORKFLOW = 'cortex-release-windows.yml';
export const MINI_APP_KIT_CLI_HOST = 'electron/cortex-cli.cjs';
export const MINI_APP_KIT_COMPUTER_INDICATOR = 'electron/cortex-computer-indicator.cjs';
export const MINI_APP_KIT_TAURI_DIST = 'scripts/cortex-tauri-dist.cjs';

export type MiniAppRuntime = 'electron' | 'tauri';

/** Where each runtime's release build writes its apps and installers. */
export const MINI_APP_OUTPUT_DIRS: Record<MiniAppRuntime, string> = { electron: 'dist-electron', tauri: 'dist-tauri' };

/** A project with src-tauri/ is a Tauri app; every other project is packaged as Electron. */
export function detectMiniAppRuntime(dir: string): MiniAppRuntime {
  return fs.existsSync(path.join(dir, 'src-tauri')) ? 'tauri' : 'electron';
}

/** Scaffold files of earlier kits (sha256). A copy the app never edited is brought
 *  up to date, so an app synced before the CLI SDK gets its wiring. */
const OUTDATED_SCAFFOLDS: Record<string, readonly string[]> = {
  'electron/main.cjs': ['85390606bd0644cb7d8be8ac6e36792e53c916c0a038eff27b3955e040c03e10'],
  'electron/preload.cjs': ['63680ef0ffff69ed835aefe2eac9caec294515592511ac4dbfe87b40d162fbe1'],
  'scripts/cortex-build.cjs': [
    'a2a69d0f668d3cbefd5117af82771a4fd214b7816105ee133e7bc2bbf1fd10de',
    '20e83a1614a0aa0d9ebfb36f23e03f15bf8d8d58857d09e94598e59b66e2963e',
  ],
};

export function isOutdatedScaffold(relative: string, content: string): boolean {
  return Boolean(OUTDATED_SCAFFOLDS[relative]?.includes(crypto.createHash('sha256').update(content).digest('hex')));
}

/** The vendored copy of the CLI SDK: its publish files only, from the one bundled with Cortex. */
function cliSdkFiles(): Record<string, string> {
  const source = miniAppCliSdkSource();
  const read = (file: string) => fs.readFileSync(path.join(source, file), 'utf8');
  const manifest = JSON.parse(read('package.json')) as { files: string[] };
  return Object.fromEntries(['package.json', ...manifest.files].map((file) => [`${MINIAPP_CLI_SDK_VENDOR_DIR}/${file}`, read(file)]));
}

const KIT_DIR = path.join('installer', 'miniapp-kit');
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface MiniAppKitInput {
  /** Release identity: lowercase letters, digits and hyphens. */
  slug: string;
  productName: string;
  /** Project-relative HTML entry (cortex-miniapp.json entry, else index.html). */
  entry: string;
  /** The icon chosen when the app was installed in Cortex. */
  icon?: InstalledAppIcon;
  /** What the project is built with; Electron when absent. */
  runtime?: MiniAppRuntime;
}

export interface MiniAppKitIdentity {
  slug: string;
  productName: string;
  appId: string;
}

function productName(name: string): string {
  const clean = name.replace(/[\u0000-\u001f"\\/:*?<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+/, '').slice(0, 60).replace(/[\s.]+$/, '');
  return clean || 'Mini App';
}

export function miniAppKitIdentity(input: Pick<MiniAppKitInput, 'slug' | 'productName'>): MiniAppKitIdentity {
  if (!SLUG_PATTERN.test(input.slug)) throw new Error('The mini app id is not a valid release name');
  return { slug: input.slug, productName: productName(input.productName), appId: `app.cortex.miniapp.${input.slug}` };
}

function template(relative: string): string {
  return fs.readFileSync(bundledReleaseFile(path.join(KIT_DIR, relative)), 'utf8');
}

function fill(text: string, values: Record<string, string>): string {
  let out = text;
  for (const [key, value] of Object.entries(values)) out = out.split(`__${key}__`).join(JSON.stringify(value));
  if (/__[A-Z_]+__/.test(out)) throw new Error('The packaging kit template has an unfilled field');
  return out;
}

/** Rewritten on every sync: relative path -> content. Deterministic, so a sync
 *  that changes nothing produces no commit. */
export function miniAppManagedFiles(input: MiniAppKitInput): Record<string, string> {
  const identity = miniAppKitIdentity(input);
  if (input.runtime === 'tauri') {
    return {
      [MINI_APP_KIT_TAURI_DIST]: fill(template(path.join('tauri', 'dist.cjs')), {
        APP_ID: identity.appId,
        PRODUCT_NAME: identity.productName,
        SLUG: identity.slug,
        RUST_TOOLCHAIN: TAURI_RECIPE.rustToolchain,
      }),
      [`.github/workflows/${MINI_APP_KIT_WORKFLOW}`]: template('release-windows-tauri.yml').split('__RUST_TOOLCHAIN_RAW__').join(TAURI_RECIPE.rustToolchain),
      ...storeSourceFiles(identity),
    };
  }
  return {
    [MINI_APP_KIT_CONFIG]: fill(template('electron-builder.config.cjs'), {
      APP_ID: identity.appId,
      PRODUCT_NAME: identity.productName,
      SLUG: identity.slug,
    }),
    [`.github/workflows/${MINI_APP_KIT_WORKFLOW}`]: template('release-windows.yml'),
    [MINI_APP_KIT_CLI_HOST]: template(path.join('electron', 'cortex-cli.cjs')),
    [MINI_APP_KIT_COMPUTER_INDICATOR]: template(path.join('electron', 'cortex-computer-indicator.cjs')),
    ...cliSdkFiles(),
    ...storeSourceFiles(identity),
  };
}

/** The shell and build script of a plain HTML app that becomes an Electron project. */
export function miniAppScaffoldFiles(runtime: MiniAppRuntime = 'electron'): Record<string, string> {
  // A Tauri project is native source already: Builder scaffolds nothing into it.
  if (runtime === 'tauri') return {};
  return {
    'electron/main.cjs': template(path.join('electron', 'main.cjs')),
    'electron/preload.cjs': template(path.join('electron', 'preload.cjs')),
    'scripts/cortex-build.cjs': template(path.join('scripts', 'cortex-build.cjs')),
  };
}

const record = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
);

/**
 * The project's package.json with what a release needs. Without one (a plain
 * HTML app) the whole native contract is written; an existing one keeps its own
 * name, scripts and dependencies, and gains only Builder's release entries.
 */
export function miniAppPackageJson(input: MiniAppKitInput, existing: Record<string, unknown> | null): Record<string, unknown> {
  const identity = miniAppKitIdentity(input);
  if (input.runtime === 'tauri') {
    if (!existing) throw new Error('A Tauri mini app needs its own package.json');
    const dist = (flag: string) => `bun ${MINI_APP_KIT_TAURI_DIST} ${flag}`;
    return {
      ...existing,
      name: existing.name ?? identity.slug,
      version: existing.version ?? '1.0.0',
      scripts: { ...record(existing.scripts), 'dist:mac': dist('--mac'), 'dist:win': dist('--win') },
    };
  }
  const base: Record<string, unknown> = existing ?? {
    name: identity.slug,
    productName: identity.productName,
    private: true,
    main: 'electron/main.cjs',
    packageManager: CORTEX_NATIVE_PACKAGE_MANAGER,
    scripts: { [CORTEX_NATIVE_BUILD_SCRIPT]: 'bun scripts/cortex-build.cjs', [CORTEX_NATIVE_RUN_SCRIPT]: 'electron .' },
    devDependencies: { electron: MINI_APP_KIT_ELECTRON },
  };
  const dist = (target: string) => `bun run ${CORTEX_NATIVE_BUILD_SCRIPT} && electron-builder ${target} --config ${MINI_APP_KIT_CONFIG} --publish never`;
  const trusted = Array.isArray(base.trustedDependencies) ? base.trustedDependencies : [];
  const devDependencies: Record<string, unknown> = { ...record(base.devDependencies), 'electron-builder': MINI_APP_KIT_BUILDER };
  // Packaged into the app, so a development-only entry would leave the DMG without it.
  delete devDependencies[MINIAPP_CLI_SDK_PACKAGE];
  return {
    ...base,
    // electron-builder refuses a package without these.
    name: base.name ?? identity.slug,
    version: base.version ?? '1.0.0',
    description: base.description ?? `${identity.productName}, a Cortex mini app.`,
    author: base.author ?? 'Cortex Mini App',
    scripts: { ...record(base.scripts), 'dist:mac': dist('--mac dmg'), 'dist:win': dist('--win nsis --x64') },
    dependencies: { ...record(base.dependencies), [MINIAPP_CLI_SDK_PACKAGE]: `file:${MINIAPP_CLI_SDK_VENDOR_DIR}` },
    devDependencies,
    trustedDependencies: trusted.includes('electron') ? trusted : [...trusted, 'electron'],
  };
}

function write(dir: string, relative: string, content: string, changed: string[]): void {
  const file = path.join(dir, relative);
  // Never through a link: it could point outside the app's folder.
  let current = dir;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Builder will not write through a symbolic link: ${relative}`);
  }
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  changed.push(relative);
}

/** Adds the ignore rules the project lacks, keeping its own. */
function mergedGitignore(dir: string): string {
  const file = path.join(dir, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const lines = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const missing = template('gitignore').split('\n').filter((line) => line && !lines.has(line));
  if (!missing.length) return current;
  return `${current}${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`;
}

/** Generates the packaging files into `dir`. `existing` is its package.json, if any. Returns the files that changed. */
export function writeMiniAppKit(dir: string, input: MiniAppKitInput, existing: Record<string, unknown> | null): string[] {
  if (Number(ELECTRON_RECIPE.electronMajor) !== Number(MINI_APP_KIT_ELECTRON.split('.')[0])) {
    throw new Error('The packaging kit Electron version no longer matches the Electron adapter');
  }
  const changed: string[] = [];
  for (const [relative, content] of Object.entries(miniAppScaffoldFiles(input.runtime))) {
    const file = path.join(dir, relative);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (current === null ? !existing : isOutdatedScaffold(relative, current)) write(dir, relative, content, changed);
  }
  for (const [relative, content] of Object.entries(miniAppManagedFiles(input))) write(dir, relative, content, changed);
  write(dir, 'package.json', `${JSON.stringify(miniAppPackageJson(input, existing), null, 2)}\n`, changed);
  write(dir, '.gitignore', mergedGitignore(dir), changed);
  return changed;
}
