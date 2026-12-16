import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isNewerReleaseTag } from './version-tag';

type Asset = { name: string; state: string; size: number; digest: string };
type Release = { tag_name: string; url: string; draft: boolean; prerelease: boolean; assets: Asset[] };
export type W3iRelease = { tag: string; digest: string; size: number };

export function compatibleW3iRelease(repo: string, releases: Release[], archive: string, script: string) {
  let best: W3iRelease | null = null;
  for (const release of releases) {
    if (release?.draft !== false || release.prerelease !== false || !Array.isArray(release.assets)
      || !/^w3i-v\d+\.\d+\.\d+$/.test(release.tag_name)
      || !release.url?.startsWith('https://api.github.com/repos/' + repo + '/releases/')) continue;
    const required = [script, archive, 'support.tar.gz'];
    if (!required.every(name => {
      const matches = release.assets.filter(a => a?.name === name);
      return matches.length === 1 && matches[0].state === 'uploaded'
        && Number.isSafeInteger(matches[0].size) && matches[0].size > 0
        && /^sha256:[0-9a-f]{64}$/.test(matches[0].digest);
    })) continue;
    const installer = release.assets.find(a => a.name === script)!;
    if (!best || isNewerReleaseTag(best.tag, release.tag_name)) {
      best = { tag: release.tag_name, digest: installer.digest.slice(7), size: installer.size };
    }
  }
  return best;
}

// gh owns its login. Never read credentials into the renderer or construct a
// shell command with a token. The returned release URL also binds the owner.
export async function privateW3iRelease(repo: string, archive: string, script: string) {
  const deadline = Date.now() + 15000;
  for (let page = 1; page <= 20; page++) {
    const timeout = deadline - Date.now();
    if (timeout <= 0) throw new Error('W3I release lookup timed out');
    const { stdout } = await promisify(execFile)('gh', [
      'api', '--hostname', 'github.com', 'repos/' + repo + '/releases?per_page=100&page=' + page,
    ], {
      timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', PATH: process.platform === 'darwin'
        ? '/opt/homebrew/bin:/usr/local/bin:' + process.env.PATH : process.env.PATH },
    });
    const releases = JSON.parse(stdout);
    if (!Array.isArray(releases)) throw new Error('Invalid release list');
    const match = compatibleW3iRelease(repo, releases, archive, script);
    if (match || releases.length < 100) return match;
  }
  return null;
}
