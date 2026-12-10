// Builds the App Store assets of a mini app release from the apps electron-builder
// just produced: one .app.tar.gz per architecture, the package that pins them
// (`<id>-<version>.tar.gz`) and the release description a registry entry is made
// from. Package files come from Cortex's own bundle, never from the workspace.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as tar from 'tar';
import { validateAppArtifactDescriptor, type AppArtifactTarget } from '../../../appstore/artifact-descriptor';
import { parseCortexAppManifestBytes } from '../../../appstore/manifest';
import { releaseAssetUrl } from '../../core';
import type { ValidatedArtifact } from '../../release-plan';
import { MINI_APP_ICON_FILE } from '../icon';
import { MINI_APP_OUTPUT_DIRS, type MiniAppRuntime } from '../kit';
import {
  STORE_APPS_DIR, STORE_MIN_API, STORE_REDIRECT_HOSTS, STORE_STATIC_FILES,
  storeAppId, storeManifestText, storePackageJsonText, storeStaticFile,
} from './layout';

const APP_FOLDERS = { arm64: 'mac-arm64', x64: 'mac' } as const;
export type StoreArch = keyof typeof APP_FOLDERS;
export type StoreSigning = 'adhoc' | 'developer-id';

export interface StoreRelease {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  tag: string;
  commit: string;
  repository: string;
  minCortexApi: string;
  signing: StoreSigning;
  teamId: string | null;
  manifestUrl: string;
  manifestSha256: string;
  archive: { url: string; bytes: number; sha256: string; allowedRedirectHosts: string[] };
  platforms: string[];
  iconUrl: string | null;
}

export const storeReleaseName = (id: string, version: string) => `${id}-${version}.release.json`;

const sha256 = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');

async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The Developer ID team of a bundle, or null for an ad-hoc signature. */
export function bundleTeamId(bundle: string): string | null {
  const result = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`The built app carries no readable signature: ${path.basename(bundle)}`);
  const team = /^TeamIdentifier=(.+)$/m.exec(result.stderr)?.[1]?.trim();
  return team && /^[A-Z0-9]{10}$/.test(team) ? team : null;
}

function builtBundle(workspace: string, arch: StoreArch, runtime: MiniAppRuntime): { dir: string; name: string } {
  const dir = path.join(workspace, MINI_APP_OUTPUT_DIRS[runtime], APP_FOLDERS[arch]);
  const name = fs.existsSync(dir) ? fs.readdirSync(dir).find((entry) => entry.endsWith('.app')) : undefined;
  if (!name) throw new Error(`The ${arch} build produced no app to package for the App Store`);
  return { dir, name };
}

/** Archives a bundle and describes it exactly as the engine will check it. */
async function archiveBundle(dir: string, name: string, file: string, url: string): Promise<AppArtifactTarget> {
  await tar.create({ file, gzip: true, portable: true, cwd: dir }, [name]);
  let entries = 0;
  let uncompressed = 0;
  const links: { path: string; target: string }[] = [];
  await tar.t({
    file,
    strict: true,
    onReadEntry(entry) {
      entries += 1;
      uncompressed += entry.size;
      if (entry.type === 'SymbolicLink') links.push({ path: entry.path.replace(/\/$/, ''), target: String(entry.linkpath) });
      entry.resume();
    },
  });
  const bytes = fs.statSync(file).size;
  return {
    artifacts: [{
      id: 'app',
      kind: 'tar.gz',
      url,
      allowedRedirectHosts: STORE_REDIRECT_HOSTS,
      bytes,
      sha256: await sha256File(file),
      installRelativePath: STORE_APPS_DIR,
      archivePolicy: {
        stripComponents: 0,
        maxEntries: entries,
        expectedUncompressedBytes: uncompressed,
        maxUncompressedBytes: Math.max(uncompressed, bytes),
        allowedSymlinks: links,
      },
    }],
    expectedInstalledPaths: [
      `${STORE_APPS_DIR}/${name}/Contents/Info.plist`,
      `${STORE_APPS_DIR}/${name}/Contents/MacOS/${name.slice(0, -'.app'.length)}`,
    ],
  };
}

export interface StorePackageInput {
  workspace: string;
  slug: string;
  productName: string;
  repo: string;
  tag: string;
  version: string;
  commit: string;
  arches: readonly StoreArch[];
  runtime?: MiniAppRuntime;
}

/** Writes the store assets under <output dir>/store and returns what to upload. */
export async function buildStorePackage(input: StorePackageInput): Promise<{ release: StoreRelease; artifacts: ValidatedArtifact[] }> {
  const id = storeAppId(input.slug);
  const out = path.join(input.workspace, MINI_APP_OUTPUT_DIRS[input.runtime ?? 'electron'], 'store');
  const stage = path.join(out, 'package');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const artifacts: ValidatedArtifact[] = [];
  const upload = (key: string, file: string) => artifacts.push({ key, path: file, uploadName: path.basename(file) });
  const assetUrl = (name: string) => releaseAssetUrl(input.repo, input.tag, name);

  const targets: Record<string, AppArtifactTarget> = {};
  let bundleName = '';
  const teams = new Set<string | null>();
  for (const arch of input.arches) {
    const built = builtBundle(input.workspace, arch, input.runtime ?? 'electron');
    bundleName ||= built.name;
    if (built.name !== bundleName) throw new Error('The architectures built apps with different names');
    teams.add(bundleTeamId(path.join(built.dir, built.name)));
    const name = `${input.slug}-${input.version}-mac-${arch}.app.tar.gz`;
    const file = path.join(out, name);
    targets[`darwin-${arch}`] = await archiveBundle(built.dir, built.name, file, assetUrl(name));
    upload(`storeApp-${arch}`, file);
  }
  if (teams.size !== 1) throw new Error('The architectures were signed by different identities');
  const teamId = [...teams][0];
  const signing: StoreSigning = teamId ? 'developer-id' : 'adhoc';

  const manifest = storeManifestText({ slug: input.slug, productName: input.productName, version: input.version });
  parseCortexAppManifestBytes(Buffer.from(manifest));
  const descriptor = { schemaVersion: 1, targets };
  validateAppArtifactDescriptor(descriptor);
  const files: Record<string, string> = {
    'cortex-app.json': manifest,
    'package.json': storePackageJsonText({ slug: input.slug, version: input.version }),
    'app.json': `${JSON.stringify({ schemaVersion: 1, name: input.productName, bundleName, bundleId: `app.cortex.miniapp.${input.slug}`, signing, teamId }, null, 2)}\n`,
    'runtime-descriptor.json': `${JSON.stringify(descriptor, null, 2)}\n`,
  };
  for (const relative of STORE_STATIC_FILES) files[relative] = storeStaticFile(relative);
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(stage, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const archive = path.join(out, `${id}-${input.version}.tar.gz`);
  // Directories are listed as directories: the registry rejects an implicit one.
  await tar.create({ file: archive, gzip: true, portable: true, noMtime: true, cwd: stage },
    ['app.json', 'control', 'cortex', 'cortex-app.json', 'lib', 'package.json', 'runtime-descriptor.json']);
  upload('storePackage', archive);

  const manifestName = `${id}-${input.version}.cortex-app.json`;
  fs.writeFileSync(path.join(out, manifestName), manifest);
  upload('storeManifest', path.join(out, manifestName));

  let iconUrl: string | null = null;
  const icon = path.join(input.workspace, MINI_APP_ICON_FILE);
  if (fs.lstatSync(icon, { throwIfNoEntry: false })?.isFile()) {
    const name = `${id}-icon.png`;
    fs.copyFileSync(icon, path.join(out, name));
    upload('storeIcon', path.join(out, name));
    iconUrl = assetUrl(name);
  }

  const release: StoreRelease = {
    schemaVersion: 1,
    id,
    name: input.productName,
    version: input.version,
    tag: input.tag,
    commit: input.commit,
    repository: `https://github.com/${input.repo}`,
    minCortexApi: STORE_MIN_API,
    signing,
    teamId,
    manifestUrl: assetUrl(manifestName),
    manifestSha256: sha256(Buffer.from(manifest)),
    archive: {
      url: assetUrl(path.basename(archive)),
      bytes: fs.statSync(archive).size,
      sha256: await sha256File(archive),
      allowedRedirectHosts: STORE_REDIRECT_HOSTS,
    },
    platforms: Object.keys(targets),
    iconUrl,
  };
  const releaseFile = path.join(out, storeReleaseName(id, input.version));
  fs.writeFileSync(releaseFile, `${JSON.stringify(release, null, 2)}\n`);
  upload('storeRelease', releaseFile);
  return { release, artifacts };
}
