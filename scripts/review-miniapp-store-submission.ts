// The team's review of a mini app's App Store submission. It re-verifies the
// published release from scratch (the author's preflight is never the proof:
// the submission endpoint is public) and prints what to add to thisiscortex:
// the pinned package registry entry and the listing.
//
//   bun scripts/review-miniapp-store-submission.ts --release-url <Store release column> \
//     --package-sha256 <column> --manifest-sha256 <column> \
//     [--tagline …] [--short-description …] [--category …] [--description …]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verifyStoreRelease } from '../lib/builder/miniapps/store/verify-release';

const RELEASE_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/releases\/download\/([^/]+)\/mini-([a-z0-9-]+)-\d+\.\d+\.\d+\.release\.json$/;

function option(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] ?? '' : '';
}

async function repositoryId(repo: string): Promise<number> {
  const response = await fetch(`https://api.github.com/repos/${repo}`, { headers: { 'User-Agent': 'cortex-store-review' }, signal: AbortSignal.timeout(30_000) });
  const body = await response.json().catch(() => null) as { id?: number } | null;
  if (!response.ok || !body?.id) throw new Error(`GitHub answered ${response.status} for ${repo}`);
  return body.id;
}

async function main(): Promise<void> {
  const match = RELEASE_URL.exec(option('release-url'));
  const submitted = { package: option('package-sha256'), manifest: option('manifest-sha256') };
  if (!match || !submitted.package || !submitted.manifest) {
    throw new Error('Usage: --release-url <…release.json> --package-sha256 <hex> --manifest-sha256 <hex>');
  }
  const [, repo, tag, slug] = match;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-store-review-'));
  try {
    const result = await verifyStoreRelease({ repo, tag, slug, workDir });
    for (const check of result.checks) console.error(`${check.ok ? 'ok  ' : check.advisory ? 'note' : 'FAIL'}  ${check.name}: ${check.detail}`);
    const release = result.release;
    if (!result.ok || !release) throw new Error('The release does not pass. Do not list it.');
    if (release.archive.sha256 !== submitted.package || release.manifestSha256 !== submitted.manifest) {
      throw new Error('The release changed since it was submitted. Ask the author to submit again.');
    }
    const notes = [
      'macOS only. Uninstalling keeps the app’s own data.',
      ...(release.signing === 'adhoc' ? ['The publisher is not verified by Apple: this app is not notarized.'] : []),
    ];
    console.log(JSON.stringify({
      registryEntry: {
        id: release.id,
        version: release.version,
        repository: release.repository,
        manifestUrl: release.manifestUrl,
        manifestSha256: release.manifestSha256,
        archive: release.archive,
      },
      listing: {
        id: release.id,
        name: release.name,
        kind: 'app',
        status: 'available',
        installer: 'script',
        tagline: option('tagline'),
        description: option('description'),
        shortDescription: option('short-description'),
        category: option('category'),
        latestVersion: release.version,
        repository_id: await repositoryId(repo),
        minCortexApi: release.minCortexApi,
        ...(release.iconUrl ? { logo_url: release.iconUrl } : {}),
        details: { about: option('description'), highlights: [], notes },
      },
    }, null, 2));
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
