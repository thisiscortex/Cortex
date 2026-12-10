// The Cortex App Store package of a mini app: a manifest-driven `artifact` app
// whose artifact is the mini app's own .app (docs/NEW_APP_PLAYBOOK.md). Builder
// owns every file of it; the app's folder carries them under appstore/ so the
// source shows what a store install runs.

import fs from 'node:fs';
import path from 'node:path';
import { bundledReleaseFile } from '../../process';

export const STORE_SOURCE_DIR = 'appstore';
export const STORE_ID_PREFIX = 'mini-';
export const STORE_MIN_API = '1.17';
export const STORE_APPS_DIR = 'vendor';
export const STORE_REDIRECT_HOSTS = ['objects.githubusercontent.com', 'release-assets.githubusercontent.com'];

/** Shipped in the package exactly as Cortex bundles them. */
export const STORE_STATIC_FILES = ['lib/native.mjs', 'control/server.mjs', 'cortex/adapter.mjs', 'cortex/before-remove.mjs'] as const;
/** The version a source manifest carries; a release writes its own into the package. */
export const STORE_SOURCE_VERSION = '0.0.0';

export const storeAppId = (slug: string) => `${STORE_ID_PREFIX}${slug}`;

export function storeStaticFile(relative: (typeof STORE_STATIC_FILES)[number]): string {
  return fs.readFileSync(bundledReleaseFile(path.join('installer', 'miniapp-kit', 'appstore', relative)), 'utf8');
}

export function storeManifestText(input: { slug: string; productName: string; version: string }): string {
  return `${JSON.stringify({
    schemaVersion: 1,
    id: storeAppId(input.slug),
    name: input.productName,
    kind: 'app',
    version: input.version,
    cortexApiRange: `>=${STORE_MIN_API} <2`,
    install: { strategy: 'artifact', artifact: { descriptorRef: 'runtime-descriptor.json' }, adapter: 'cortex/adapter.mjs' },
    lifecycle: { beforeRemove: 'cortex/before-remove.mjs' },
    run: {
      managed: {
        services: [{
          id: 'control',
          healthPath: '/health',
          portRange: [4920, 4950],
          portAllocation: 'host',
          portEnv: 'MINIAPP_CONTROL_PORT',
          activation: 'on-demand',
          start: { cmd: 'node', args: ['control/server.mjs'] },
        }],
      },
    },
    surfaces: { window: { title: input.productName, service: 'control', launchPath: '/api/launch' }, settings: false, skills: [] },
    permissions: [],
  }, null, 2)}\n`;
}

export function storePackageJsonText(input: { slug: string; version: string }): string {
  return `${JSON.stringify({ name: storeAppId(input.slug), version: input.version, private: true, type: 'module' }, null, 2)}\n`;
}

/** What a sync writes into the app folder: relative path -> content. */
export function storeSourceFiles(input: { slug: string; productName: string }): Record<string, string> {
  const files: Record<string, string> = {
    'cortex-app.json': storeManifestText({ ...input, version: STORE_SOURCE_VERSION }),
    'package.json': storePackageJsonText({ slug: input.slug, version: STORE_SOURCE_VERSION }),
  };
  for (const relative of STORE_STATIC_FILES) files[relative] = storeStaticFile(relative);
  return Object.fromEntries(Object.entries(files).map(([name, content]) => [`${STORE_SOURCE_DIR}/${name}`, content]));
}
