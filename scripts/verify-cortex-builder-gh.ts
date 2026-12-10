// Verifier for Cortex Builder's GitHub CLI sign-in (lib/builder/gh-cli.ts and
// the gh paths of lib/builder/auth.ts).
//
// Hermetic: GH_BIN points at a scripted stand-in for `gh`, GitHub's API is a
// fetch stub, and every Builder path is redirected into a temp directory, so
// this never touches the developer's real gh login, token or repositories.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-gh-state-'));
const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-gh-stub-'));
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-gh-project-'));
const TOKEN = 'gho_stubtoken0123456789abcdefghijklmnop';

process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = projectDir;
// Inherited tokens must never reach gh; the stub logs what it sees.
process.env.GH_TOKEN = 'leaked-from-server-env';
process.env.GITHUB_TOKEN = 'leaked-from-server-env';

const stubPath = path.join(stubDir, 'gh');
fs.writeFileSync(stubPath, `#!/bin/sh
D="${stubDir}"
echo "$* | GH_TOKEN=\${GH_TOKEN:-unset} GITHUB_TOKEN=\${GITHUB_TOKEN:-unset}" >> "$D/calls.log"
case "$1 $2" in
  "--version "*|"--version") echo "gh version 9.9.9 (stub)"; exit 0;;
  "auth token") if [ -f "$D/token" ]; then cat "$D/token"; exit 0; else exit 1; fi;;
  "auth login"|"auth refresh")
    echo "! First copy your one-time code: ABCD-1234"
    echo "Open this URL to continue in your web browser: https://github.com/login/device"
    i=0
    while [ ! -f "$D/approve" ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done
    [ -f "$D/approve" ] || exit 1
    rm -f "$D/approve"
    printf '%s' "${TOKEN}" > "$D/token"
    exit 0;;
  "auth logout") echo "logout must never be called" >&2; exit 0;;
esac
exit 1
`, { mode: 0o755 });
process.env.GH_BIN = stubPath;

// GitHub's API: /user answers from `account`; everything else fails, which the
// distribution bootstrap records as an error without throwing.
const account = { login: 'octocat', scopes: 'repo, workflow' };
// The distribution repository GitHub reports: absent until created, then public or private.
const dist = { mode: 'missing' as 'missing' | 'public' | 'private', posts: [] as { private?: boolean; name?: string }[] };
const DIST_URL = 'https://api.github.com/repos/octocat/cortex-ai-sessions-dist';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url === DIST_URL) {
    return dist.mode === 'missing'
      ? json(404, { message: 'Not Found' })
      : json(200, {
        id: 77, full_name: 'octocat/cortex-ai-sessions-dist', private: dist.mode === 'private', default_branch: 'main',
        clone_url: 'https://github.com/octocat/cortex-ai-sessions-dist.git', owner: { login: 'octocat' },
        permissions: { pull: true, push: true, admin: true },
      });
  }
  if (url === `${DIST_URL}/commits/main`) return json(200, {});
  if (url === 'https://api.github.com/user/repos' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body));
    dist.posts.push(body);
    dist.mode = body.private ? 'private' : 'public';
    return json(201, {});
  }
  if (url === 'https://api.github.com/user') {
    return new Response(JSON.stringify({ login: account.login, name: 'Octo' }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'x-oauth-scopes': account.scopes },
    });
  }
  return new Response(JSON.stringify({ message: 'stubbed' }), { status: 500 });
}) as typeof fetch;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until<T>(read: () => T | null | undefined | false, what: string, timeoutMs = 8_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const authFile = path.join(stateDir, 'auth.json');
const calls = () => (fs.existsSync(path.join(stubDir, 'calls.log')) ? fs.readFileSync(path.join(stubDir, 'calls.log'), 'utf8') : '');

try {
  // A token left by the retired GitHub App is dropped on load, not trusted.
  fs.writeFileSync(authFile, JSON.stringify({ kind: 'github-app', accessToken: 'ghu_old', refreshToken: 'ghr_old' }), { mode: 0o600 });
  const store = await import('../lib/builder/store');
  assert.equal(store.builderState().auth, null, 'a github-app auth.json must not sign anyone in');
  assert.ok(!fs.existsSync(authFile), 'the legacy token file must be deleted');

  const gh = await import('../lib/builder/gh-cli');
  const auth = await import('../lib/builder/auth');

  // ── gh missing ──────────────────────────────────────────────
  process.env.GH_BIN = path.join(stubDir, 'does-not-exist');
  gh.resetGhCaches();
  const missing = await gh.ghEnvironment();
  assert.equal(missing.installed, false);
  assert.equal(missing.loggedIn, false);
  gh.startGhSession('login', async () => {});
  const missingSession = await until(() => {
    const snapshot = gh.ghSessionSnapshot();
    return snapshot?.state === 'error' ? snapshot : null;
  }, 'the missing-gh error');
  assert.match(missingSession.error || '', /not installed/);
  gh.cancelGhSession();
  process.env.GH_BIN = stubPath;
  gh.resetGhCaches();

  // ── installed, not signed in ────────────────────────────────
  const signedOut = await gh.ghEnvironment();
  assert.equal(signedOut.installed, true);
  assert.equal(signedOut.version, '9.9.9');
  assert.equal(signedOut.loggedIn, false);
  await assert.rejects(() => auth.connectExistingGh(), /not signed in/);

  // ── hidden gh auth login ────────────────────────────────────
  auth.startGhLogin();
  const withCode = await until(() => {
    const snapshot = gh.ghSessionSnapshot();
    return snapshot?.userCode && snapshot.verificationUri ? snapshot : null;
  }, 'the device code to be parsed');
  assert.equal(withCode.userCode, 'ABCD-1234');
  assert.equal(withCode.verificationUri, 'https://github.com/login/device');
  assert.equal(withCode.state, 'running');
  assert.equal(withCode.outputTail, '', 'a parsed code needs no raw output');
  assert.equal(auth.authStatus().connected, false);

  fs.writeFileSync(path.join(stubDir, 'approve'), '1');
  await until(() => gh.ghSessionSnapshot()?.state === 'done', 'the login to finish');
  const connected = auth.authStatus();
  assert.equal(connected.connected, true);
  assert.equal(connected.kind, 'gh-cli');
  assert.equal(connected.user?.login, 'octocat');
  assert.deepEqual(connected.missingScopes, []);
  assert.equal(auth.hasWorkflowScope(), true);

  // gh mode keeps no secret on disk or in any status shape.
  assert.ok(!fs.readFileSync(authFile, 'utf8').includes(TOKEN), 'auth.json must not hold the gh token');
  assert.equal(fs.statSync(authFile).mode & 0o777, 0o600);
  const { builderStatus } = await import('../lib/builder/status');
  const read = JSON.stringify(await builderStatus());
  assert.ok(!read.includes(TOKEN), 'the status read model must not carry the token');
  assert.match(read, /"installed":true/);

  // ── token resolution ────────────────────────────────────────
  const resolved = await auth.resolveAuthToken();
  assert.equal(resolved.accessToken, TOKEN);
  assert.equal(store.builderState().auth?.accessToken, TOKEN);

  // After a restart the record has no token until resolved from gh again.
  gh.resetGhCaches();
  (store.builderState().auth as { accessToken: string }).accessToken = '';
  assert.equal((await auth.resolveAuthToken()).accessToken, TOKEN);

  // ── missing scopes, then gh auth refresh ────────────────────
  account.scopes = 'repo';
  gh.resetGhCaches();
  (store.builderState().auth as { accessToken: string }).accessToken = '';
  await auth.resolveAuthToken();
  assert.deepEqual(auth.authStatus().missingScopes, ['workflow']);
  assert.equal(auth.hasWorkflowScope(), false, 'without the workflow scope CI sync stays off');
  const ci = await import('../lib/builder/ci');
  assert.equal(ci.workflowSyncEnabled(), false);

  account.scopes = 'repo, workflow';
  auth.startGhScopeRefresh();
  await until(() => gh.ghSessionSnapshot()?.userCode, 'the refresh code');
  fs.writeFileSync(path.join(stubDir, 'approve'), '1');
  await until(() => gh.ghSessionSnapshot()?.state === 'done', 'the scope refresh to finish');
  assert.deepEqual(auth.authStatus().missingScopes, []);
  assert.equal(ci.workflowSyncEnabled(), true);
  assert.match(calls(), /auth refresh -h github\.com -s repo,workflow,user/);

  // ── a different gh account resets Builder ───────────────────
  account.login = 'someone-else';
  fs.writeFileSync(path.join(stubDir, 'token'), 'gho_otheraccounttoken0123456789abcdefghij');
  gh.resetGhCaches();
  await assert.rejects(() => auth.resolveAuthToken(), /now signed in as someone-else, not octocat/);
  assert.equal(store.builderState().auth, null);
  assert.ok(!fs.existsSync(authFile));

  // ── gh signed out in the terminal ───────────────────────────
  account.login = 'octocat';
  fs.writeFileSync(path.join(stubDir, 'token'), TOKEN);
  gh.resetGhCaches();
  await auth.connectExistingGh();
  assert.equal(auth.authStatus().connected, true);
  fs.rmSync(path.join(stubDir, 'token'));
  gh.resetGhCaches();
  await assert.rejects(() => auth.resolveAuthToken(), /no longer signed in/);
  assert.equal(store.builderState().auth, null);

  // ── PAT fallback still works and is stored ──────────────────
  const pat = `github_pat_${'p'.repeat(30)}`;
  await auth.connectPat(pat);
  assert.equal(auth.authStatus().kind, 'pat');
  assert.equal(JSON.parse(fs.readFileSync(authFile, 'utf8')).accessToken, pat);
  assert.deepEqual(auth.authStatus().missingScopes, [], 'a classic token with repo and workflow is complete');
  assert.equal(auth.hasWorkflowScope(), true);
  auth.clearAuth();
  // A classic token created without the workflow scope is flagged so the UI can
  // offer to create a new one; CI sync stays off for it.
  account.scopes = 'repo';
  await auth.connectPat(`ghp_${'q'.repeat(36)}`);
  assert.deepEqual(auth.authStatus().missingScopes, ['workflow']);
  assert.equal(auth.hasWorkflowScope(), false);
  auth.clearAuth();

  // ── a private distribution repository is supported ───────────
  {
    await auth.connectPat(`ghp_${'d'.repeat(36)}`);
    const repositories = await import('../lib/builder/repositories');
    const { activeBuilderTarget } = await import('../lib/builder/workspace');
    const target = activeBuilderTarget();
    const user = { login: 'octocat', name: 'Octo' };

    dist.mode = 'private';
    dist.posts.length = 0;
    const existing = await repositories.ensureDistributionRepository(target, user, { force: true });
    assert.equal(existing.private, true, 'an existing private repository is accepted, not rejected');
    assert.equal(auth.authStatus().distributionPrivate, true);
    assert.equal(auth.authStatus().distributionError, null);
    assert.equal(dist.posts.length, 0, 'an existing repository is never recreated or changed');
    const lastPost = () => (dist.posts as { private?: boolean }[]).at(-1);

    // A missing repository is created public by default, private when configured.
    dist.mode = 'missing';
    const created = await repositories.ensureDistributionRepository(target, user, { force: true });
    assert.equal(lastPost()?.private, false);
    assert.equal(created.private, false);
    assert.equal(auth.authStatus().distributionPrivate, false);

    dist.mode = 'missing';
    process.env.CORTEX_BUILDER_DISTRIBUTION_PRIVATE = '1';
    const createdPrivate = await repositories.ensureDistributionRepository(target, user, { force: true });
    delete process.env.CORTEX_BUILDER_DISTRIBUTION_PRIVATE;
    assert.equal(lastPost()?.private, true, 'the private option creates a private repository');
    assert.equal(createdPrivate.private, true);
    auth.clearAuth();
  }

  // ── invariants across the whole run ─────────────────────────
  const log = calls();
  assert.ok(!/logout/.test(log), 'Builder must never sign the user out of gh');
  for (const line of log.split('\n').filter(Boolean)) {
    assert.match(line, /GH_TOKEN=unset GITHUB_TOKEN=unset/, `an inherited token reached gh: ${line}`);
  }
  assert.match(log, /auth login -h github\.com -p https -w -s repo,workflow,user --skip-ssh-key/);

  console.log('verify-cortex-builder-gh: ok');
} finally {
  globalThis.fetch = realFetch;
  gh_cleanup();
  for (const dir of [stateDir, stubDir, projectDir]) fs.rmSync(dir, { recursive: true, force: true });
}

function gh_cleanup(): void {
  import('../lib/builder/gh-cli').then((gh) => gh.cancelGhSession()).catch(() => {});
}
