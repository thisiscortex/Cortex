// "Submit to the Cortex App Store" for a mini app starts with this preflight of
// its last published release: the app's folder carries Builder's App Store
// source at the released commit, and the published assets install the way the
// store will install them (verify-release.ts). The result is kept per target;
// submission.ts accepts only a passing one for the release being submitted.

import fs from 'node:fs';
import path from 'node:path';
import { git } from '../../process';
import { BUILDER_DIR, ensurePrivateDir, readJsonFile, writePrivateJson } from '../../store';
import { miniAppKitIdentity } from '../kit';
import { miniAppContext, type MiniAppContext } from '../sync';
import { STORE_SOURCE_DIR, storeSourceFiles } from './layout';
import type { StoreRelease } from './package';
import { verifyStoreRelease, type StoreCheck } from './verify-release';

export const STORE_PREFLIGHT_FILE = path.join(BUILDER_DIR, 'miniapp-store-preflight.json');

export interface StorePreflight {
  targetId: string;
  tag: string;
  ok: boolean;
  checks: StoreCheck[];
  release: StoreRelease | null;
  checkedAt: number;
}

export interface StorePreflightOptions {
  fetchImpl?: typeof fetch;
  launch?: boolean;
}

const readAll = (): Record<string, StorePreflight> => readJsonFile<Record<string, StorePreflight>>(STORE_PREFLIGHT_FILE, {});

/** The saved result, only while it still describes the app's last release. */
export function savedStorePreflight(context: Pick<MiniAppContext, 'targetId' | 'record'>): StorePreflight | null {
  const saved = readAll()[context.targetId];
  return saved && saved.tag === context.record.lastPublished?.tag ? saved : null;
}

/** The released commit must carry exactly the App Store source Builder writes. */
async function checkSource(context: MiniAppContext, commit: string): Promise<StoreCheck> {
  const name = 'App source has the App Store structure';
  const expected = storeSourceFiles(miniAppKitIdentity(context.kit));
  const wrong: string[] = [];
  for (const [file, content] of Object.entries(expected)) {
    const committed = await git(context.source.path, ['show', `${commit}:${file}`]).then((result) => result.stdout, () => null);
    // git's runner trims its output, so compare without trailing newlines.
    if (committed?.trimEnd() !== content.trimEnd()) wrong.push(file);
  }
  return wrong.length
    ? { name, ok: false, fix: 'options', detail: `Missing or edited in the released commit: ${wrong.join(', ')}. Sync the source and publish again.` }
    : { name, ok: true, detail: `${STORE_SOURCE_DIR}/ at ${commit.slice(0, 7)}` };
}

const running = new Set<string>();

export async function runStorePreflight(key: unknown, options: StorePreflightOptions = {}): Promise<StorePreflight> {
  const context = miniAppContext(key);
  const { targetId, record, slug } = context;
  if (running.has(targetId)) throw Object.assign(new Error('A Store preflight is already running'), { code: 'STORE_PREFLIGHT_RUNNING' });
  running.add(targetId);
  const workDir = path.join(BUILDER_DIR, 'store-preflight', targetId);
  try {
    const published = record.lastPublished;
    let result: StorePreflight;
    if (!published) {
      result = { targetId, tag: '', ok: false, release: null, checkedAt: Date.now(), checks: [{ name: 'Published release', ok: false, fix: 'options', detail: 'Publish a release with the Cortex App Store package first.' }] };
    } else {
      fs.rmSync(workDir, { recursive: true, force: true });
      ensurePrivateDir(path.dirname(workDir));
      ensurePrivateDir(workDir);
      const verified = await verifyStoreRelease({ repo: published.repo, tag: published.tag, slug, workDir, ...options });
      const checks = [...verified.checks];
      if (verified.release) checks.unshift(await checkSource(context, verified.release.commit));
      const ok = verified.ok && checks.every((check) => check.ok || check.advisory);
      result = { targetId, tag: published.tag, ok, checks, release: ok ? verified.release : null, checkedAt: Date.now() };
      writePrivateJson(STORE_PREFLIGHT_FILE, { ...readAll(), [targetId]: result });
    }
    console.info(JSON.stringify({ event: 'builder.store.preflight', targetId, tag: result.tag, ok: result.ok, failed: result.checks.filter((check) => !check.ok && !check.advisory).map((check) => check.name) }));
    return result;
  } finally {
    running.delete(targetId);
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
