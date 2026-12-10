import fs from 'fs';
import { EngineError, type FetchSource, type FetchSourceRequest } from './types';

/**
 * Fetch a pinned checkout.
 *
 * A shallow fetch of the exact commit, never a branch: the manifest names a
 * 40-character SHA and that is the only thing that may land on disk. `git
 * fetch <sha>` fails outright if the server will not serve that object, which
 * is the behaviour we want — silently getting a different tree is the failure
 * this whole architecture exists to prevent.
 */
export const gitFetchSource: FetchSource = async ({ source, destination, run }: FetchSourceRequest) => {
  fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
  const cwd = destination;

  // Adapters apply reviewed patches after checkout too. Scope canonical bytes
  // to Windows and this app-owned repository; preserve other hosts' Git behavior.
  const windowsConfig: Array<[string, string[]]> = process.platform === 'win32' ? [
    ['git', ['config', '--local', 'core.autocrlf', 'false']],
    ['git', ['config', '--local', 'core.eol', 'lf']],
  ] : [];
  const steps: Array<[string, string[]]> = [
    ['git', ['init', '-q']],
    ...windowsConfig,
    ['git', ['remote', 'add', 'origin', source.repo]],
    ['git', ['fetch', '--depth', '1', '-q', 'origin', source.commit]],
    // Integrity checks compare source bytes with the signed upstream pin.
    // Scope line-ending policy to this checkout; never change user git config.
    ['git', process.platform === 'win32'
      ? ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'checkout', '-q', 'FETCH_HEAD']
      : ['checkout', '-q', 'FETCH_HEAD']],
  ];

  for (const [command, args] of steps) {
    const result = await run(command, args, { cwd });
    if (result.code !== 0) {
      throw new EngineError(
        `Could not fetch ${source.repo} at ${source.commit.slice(0, 12)}: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
        'source_fetch_failed',
      );
    }
  }

  // Prove we landed on the pinned commit rather than trusting the fetch.
  const head = await run('git', ['rev-parse', 'HEAD'], { cwd });
  const actual = head.stdout.trim();
  if (head.code !== 0 || actual !== source.commit) {
    throw new EngineError(
      `The checkout of ${source.repo} is at ${actual || 'an unknown commit'}, not the pinned ${source.commit}.`,
      'source_pin_mismatch',
    );
  }
};
