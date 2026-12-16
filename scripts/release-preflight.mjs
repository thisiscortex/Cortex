#!/usr/bin/env node
// Read-only pre-flight for a direct Cortex/W3I release (docs/RELEASE.md step 1).
// It changes nothing: no fetch, tag, checkout, build, upload or release call,
// and it never prints a secret. Exit status 1 when any check FAILs.
//
// Usage: bun run release:preflight cortex-vX.Y.Z [--clone ../cortex-release] [--commit <sha>]
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { checkRemote, w3iRepository } from './release-repository.mjs';
import os from 'node:os';
import path from 'node:path';
import { releasePreflightRoot } from './release-preflight-path.mjs';

const root = releasePreflightRoot(import.meta.url);
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const tag = args.find((arg, index) => !arg.startsWith('--') && !args[index - 1]?.startsWith('--'));

let failures = 0;
const report = (status, label, detail = '') => {
  if (status === 'FAIL') failures += 1;
  console.log(`${status.padEnd(4)} ${label}${detail ? ` — ${detail}` : ''}`);
};
const run = (command, argv, options = {}) => spawnSync(command, argv, { cwd: root, encoding: 'utf8', ...options });
const git = (...argv) => execFileSync('git', argv, { cwd: root, encoding: 'utf8' }).trim();

const match = /^(cortex|w3i)-v(\d+)\.(\d+)\.(\d+)$/.exec(tag || '');
if (!match) {
  console.error('usage: bun run release:preflight cortex-vX.Y.Z [--clone ../cortex-release] [--commit <sha>]');
  process.exit(2);
}
const product = match[1];
const branch = product === 'cortex' ? 'main' : 'w3i-main';
const tokenKey = `SENTRY_AUTH_TOKEN_${product.toUpperCase()}`;
const skipSentry = process.env.CORTEX_RELEASE_SKIP_SENTRY === '1';
if (process.env.CORTEX_RELEASE_SKIP_SENTRY && !skipSentry) {
  report('FAIL', 'Sentry source-map setting', 'CORTEX_RELEASE_SKIP_SENTRY must be 1 when set');
}
const clone = path.resolve(root, option('clone', product === 'cortex' ? '../cortex-release' : '../w3i-release'));

// Source tags stay on origin. W3I assets live in the private distribution repository.
const origin = git('remote', 'get-url', 'origin');
const sourceRepo = (/github\.com[:/](.+?)(?:\.git)?$/.exec(origin) || [])[1] || '';
report(sourceRepo ? 'OK' : 'FAIL', 'source repository', sourceRepo || 'Expected a GitHub origin');

// Check the exact release commit even if preflight runs from the other product branch.
// 1. Release commit: origin/<branch> as last fetched (run `git fetch -q origin` first), or --commit.
const commitRef = option('commit', `origin/${branch}`);
let commit = '';
try {
  commit = git('rev-parse', '--verify', `${commitRef}^{commit}`);
  report('OK', 'release commit', `${commit.slice(0, 12)} (${commitRef}) ${git('log', '-1', '--format=%s', commit)}`);
} catch {
  report('FAIL', 'release commit', `cannot resolve ${commitRef}`);
}

let distRepo = process.env.PUBLISH_REPO || sourceRepo;
if (product === 'w3i' && commit) {
  distRepo = w3iRepository(JSON.parse(git('show', commit + ':products/w3i/profile.json')));
  if (process.env.PUBLISH_REPO && process.env.PUBLISH_REPO !== distRepo) {
    report('FAIL', 'W3I distribution', 'Unset the conflicting PUBLISH_REPO override.');
  }
  if (!git('show', commit + ':release-macos-local.sh').includes('release-repository.mjs --check')) {
    report('FAIL', 'W3I routing', 'The selected commit predates private distribution routing.');
  }
}
console.log('     release repository: ' + distRepo);

// 2. The tag must be unused everywhere (a local tag at the release commit is fine).
const remoteTags = run('git', ['ls-remote', '--tags', 'origin', `${product}-v*`]);
if (remoteTags.status !== 0) {
  report('FAIL', 'remote tags', remoteTags.stderr.trim());
} else {
  const names = remoteTags.stdout.split('\n').map((line) => line.split('refs/tags/')[1]).filter(Boolean).map((name) => name.replace(/\^\{\}$/, ''));
  const version = (name) => (/v(\d+)\.(\d+)\.(\d+)$/.exec(name) || []).slice(1).map(Number);
  const highest = [...new Set(names)].filter((name) => version(name).length === 3)
    .sort((a, b) => version(a).reduce((acc, part, i) => acc || part - version(b)[i], 0)).pop();
  console.log(`     highest pushed tag: ${highest || '<none>'}`);
  report(names.includes(tag) ? 'FAIL' : 'OK', 'tag not pushed', names.includes(tag) ? `${tag} already exists on origin; take the next version` : tag);
}
const localTag = run('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`]);
if (localTag.status === 0) {
  const same = localTag.stdout.trim() === commit;
  report(same ? 'OK' : 'FAIL', 'local tag', same ? `${tag} already points at the release commit` : `${tag} exists locally at another commit`);
}

// 3. No release or draft for the tag in the dist repository; gh is authenticated.
const auth = run('gh', ['auth', 'status']);
report(auth.status === 0 ? 'OK' : 'FAIL', 'gh auth', auth.status === 0 ? '' : 'run `gh auth login`');
if (auth.status === 0) {
  if (product === 'w3i') {
    try {
      checkRemote(sourceRepo, distRepo);
      report('OK', 'private W3I distribution', distRepo);
    } catch {
      report('FAIL', 'private W3I distribution', 'Check the exact owner, visibility, write permission and default branch of ' + distRepo);
    }
  }
  const view = run('gh', ['release', 'view', tag, '--repo', distRepo, '--json', 'isDraft']);
  if (view.status === 0) report('FAIL', 'no release for tag', `${distRepo} already has ${tag} (${JSON.parse(view.stdout).isDraft ? 'draft' : 'published'})`);
  else if (/not found/i.test(view.stderr)) report('OK', 'no release for tag', `${tag} not in ${distRepo}`);
  else report('FAIL', 'no release for tag', view.stderr.trim());
}

// 4. Sentry token under the product-specific name, in .env.local (never .env),
// unless the owner explicitly requested a source-map upload skip.
const hasToken = (file) => fs.existsSync(file)
  && fs.readFileSync(file, 'utf8').split('\n').some((line) => new RegExp(`^\\s*(export\\s+)?${tokenKey}=["']?[^"'\\s]+`).test(line));
if (skipSentry) report('WARN', 'Sentry source-map upload', 'skipped by explicit owner request');
else report(hasToken(path.join(root, '.env.local')) ? 'OK' : 'FAIL', `${tokenKey} in main checkout .env.local`);
if (!skipSentry && !hasToken(path.join(root, '.env.local')) && fs.existsSync(path.join(root, '.env'))
  && /^\s*(export\s+)?SENTRY_AUTH_TOKEN=/m.test(fs.readFileSync(path.join(root, '.env'), 'utf8'))) {
  console.log(`     .env has a plain SENTRY_AUTH_TOKEN line; the release scripts never read .env. Ask the owner to put ${tokenKey}=<token> in .env.local.`);
}
if (fs.existsSync(clone)) {
  report(fs.existsSync(path.join(clone, '.git')) ? 'OK' : 'FAIL', 'release clone', clone);
  if (!skipSentry) report(hasToken(path.join(clone, '.env.local')) ? 'OK' : 'FAIL', `${tokenKey} in release clone .env.local`);
} else {
  report('WARN', 'release clone', `${clone} does not exist yet; create it in docs/RELEASE.md step 3`);
}

// 5. Apple signing: notarization credentials and a Developer ID identity.
const signing = process.env.CORTEX_SIGNING_DIR || path.join(os.homedir(), 'signing');
const notaryEnv = path.join(signing, 'notary.env');
if (fs.existsSync(notaryEnv)) {
  const text = fs.readFileSync(notaryEnv, 'utf8');
  const missing = ['NOTARY_P8', 'NOTARY_KEY_ID', 'NOTARY_ISSUER_ID'].filter((key) => !new RegExp(`^\\s*(export\\s+)?${key}=\\S`, 'm').test(text));
  report(missing.length ? 'FAIL' : 'OK', 'notary.env', missing.length ? `missing ${missing.join(', ')}` : notaryEnv);
} else {
  report('FAIL', 'notary.env', `${notaryEnv} not found`);
}
const hasP8 = fs.existsSync(signing) && fs.readdirSync(signing).some((name) => name.endsWith('.p8'));
report(hasP8 ? 'OK' : 'FAIL', 'notary API key (.p8)', signing);
const identity = run('security', ['find-identity', '-v', '-p', 'codesigning']);
report(/Developer ID Application/.test(identity.stdout) ? 'OK' : 'FAIL', 'Developer ID Application identity in keychain');
report(run('arch', ['-x86_64', '/usr/bin/true']).status === 0 ? 'OK' : 'FAIL', 'Rosetta 2 (x64 launch smoke)');

// 6. Toolchain pinned by the repository.
const pinned = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).packageManager;
const bun = run('bun', ['--version']);
report(`bun@${bun.stdout.trim()}` === pinned ? 'OK' : 'FAIL', 'bun version', `have bun@${bun.stdout.trim()}, need ${pinned}`);

// 7. Release-candidate protocol tests.
const rc = run('node', ['--test', 'scripts/release-candidate.test.mjs', 'scripts/release-preflight-path.test.mjs']);
report(rc.status === 0 ? 'OK' : 'FAIL', 'verify:release-candidate');

// 8. Windows PC reachability (informational: the handoff can also go through the owner).
const ssh = run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'windows', 'exit'], { timeout: 10000 });
report(ssh.status === 0 ? 'OK' : 'WARN', 'ssh windows', ssh.status === 0 ? 'reachable' : 'not reachable; hand the Windows step to the owner (docs/RELEASE.md step 5)');

console.log(failures ? `\nPRE-FLIGHT FAILED (${failures}). Stop and ask the owner before building.` : '\nPRE-FLIGHT PASSED');
process.exit(failures ? 1 : 0);
