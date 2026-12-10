import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ClaudeQuotaAuthError, classifyRejectedClaudeCredential, claudeCredentialLocation, parseClaudeOAuthCredential, readClaudeOAuthCredential, withClaudeOAuthRecovery } from '../lib/claude-oauth';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-oauth-'));
const previous = { ...process.env };
const credentialFile = path.join(root, '.credentials.json');
const modeFile = path.join(root, 'mode');
const callsFile = path.join(root, 'calls');
const oldToken = 'fixture-access-private';
const refreshToken = 'fixture-refresh-private';
function writeCredential(token = oldToken, grant = refreshToken, grantExpiry = Date.now() + 86_400_000) {
  fs.writeFileSync(credentialFile, JSON.stringify({ claudeAiOauth: { accessToken: token, refreshToken: grant,
    expiresAt: Date.now() - 1000, refreshTokenExpiresAt: grantExpiry, scopes: ['user:profile', 'user:inference'], subscriptionType: 'pro' } }), { mode: 0o600 });
}
const unauthorized = () => Object.assign(new Error('HTTP 401'), { status: 401 });
try {
  process.env.CLAUDE_CONFIG_DIR = root;
  delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  for (const key of ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']) delete process.env[key];
  assert.equal(claudeCredentialLocation().service, `Claude Code-credentials-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`);
  assert.equal(claudeCredentialLocation({}, root).service, 'Claude Code-credentials');
  assert.throws(() => parseClaudeOAuthCredential({ accessToken: 'private-token\ninvalid' }), error => error instanceof ClaudeQuotaAuthError && !error.message.includes('private-token'));
  assert.equal(claudeCredentialLocation({ CLAUDE_SECURESTORAGE_CONFIG_DIR: '' }, root).file, path.join(root, '.claude', '.credentials.json'));
  writeCredential();
  assert.equal((await readClaudeOAuthCredential()).token, oldToken, 'a protected credential file is supported, including macOS Keychain fallback');

  let reads = 0;
  let classified = 0;
  const initial = parseClaudeOAuthCredential(JSON.parse(fs.readFileSync(credentialFile, 'utf8')));
  const rotated = { ...initial, token: 'sibling-rotated-token' };
  const afterSibling = await withClaudeOAuthRecovery(async auth => {
    if (auth.token === oldToken) throw unauthorized();
    return auth.token;
  }, { read: async () => ++reads === 1 ? initial : rotated, classify: async () => { classified++; return new ClaudeQuotaAuthError('unavailable', 'x'); } });
  assert.equal(afterSibling, rotated.token);
  assert.equal(classified, 0, 'a sibling refresh must be adopted before classifying the rejection');
  let attempts = 0;
  await assert.rejects(withClaudeOAuthRecovery(async () => { attempts++; throw unauthorized(); }, {
    read: async () => initial, classify: async () => new ClaudeQuotaAuthError('unavailable', 'fixture'),
  }), error => error instanceof ClaudeQuotaAuthError && error.authState === 'unavailable');
  assert.equal(attempts, 1, 'an unrotated rejected token is never sent twice');
  await assert.rejects(withClaudeOAuthRecovery(async () => { throw Object.assign(new Error('HTTP 429'), { status: 429 }); }, {
    read: async () => initial, classify: async () => { throw new Error('429 must not be classified as authentication'); },
  }), /429/);

  // An expired but still-signed-in grant is renewed by the CLI itself, then retried once.
  let refreshes = 0;
  let renewedReads = 0;
  const renewed = { ...initial, token: 'cli-renewed-token' };
  const afterRefresh = await withClaudeOAuthRecovery(async auth => {
    if (auth.token === oldToken) throw unauthorized();
    return auth.token;
  }, {
    read: async () => refreshes ? (renewedReads++, renewed) : initial,
    classify: async () => new ClaudeQuotaAuthError('unavailable', 'fixture'),
    refresh: async () => { refreshes++; },
  });
  assert.equal(afterRefresh, renewed.token);
  assert.equal(refreshes, 1);
  refreshes = 0;
  await assert.rejects(withClaudeOAuthRecovery(async () => { throw unauthorized(); }, {
    read: async () => initial, classify: async () => new ClaudeQuotaAuthError('reauth_required', 'signed out'), refresh: async () => { refreshes++; },
  }), error => error instanceof ClaudeQuotaAuthError && error.authState === 'reauth_required');
  assert.equal(refreshes, 0, 'a signed-out account is never sent through a CLI refresh');
  await assert.rejects(withClaudeOAuthRecovery(async () => { throw unauthorized(); }, {
    read: async () => ({ ...initial, refreshExpiresAt: Date.now() - 1 }), classify: async () => new ClaudeQuotaAuthError('unavailable', 'fixture'), refresh: async () => { refreshes++; },
  }), ClaudeQuotaAuthError);
  assert.equal(refreshes, 0, 'an expired refresh token is not worth a CLI turn');
  let stillRejected = 0;
  await assert.rejects(withClaudeOAuthRecovery(async () => { stillRejected++; throw unauthorized(); }, {
    read: async () => initial, classify: async () => new ClaudeQuotaAuthError('unavailable', 'fixture'), refresh: async () => { refreshes++; },
  }), error => error instanceof ClaudeQuotaAuthError && error.authState === 'unavailable');
  assert.equal(stillRejected, 1, 'a refresh that changed nothing never resends the rejected token');

  // A rejected stored grant is classified from `claude auth status` only.
  const signedIn = await classifyRejectedClaudeCredential(initial, async () => ({ loggedIn: true }));
  assert.equal(signedIn.authState, 'unavailable', 'an expired access token on a signed-in CLI is not a sign-out');
  const probeFailed = await classifyRejectedClaudeCredential(initial, async () => ({ loggedIn: false, error: 'timeout' }));
  assert.equal(probeFailed.authState, 'unavailable', 'an inconclusive probe never asks for a new login');
  const signedOut = await classifyRejectedClaudeCredential(initial, async () => ({ loggedIn: false }));
  assert.equal(signedOut.authState, 'reauth_required');
  assert.equal(signedOut.message.includes(refreshToken), false);

  if (process.platform !== 'win32') {
    const bin = path.join(root, 'claude');
    fs.writeFileSync(bin, `#!${process.execPath}\nconst fs = require('node:fs');
const root = process.env.CLAUDE_CONFIG_DIR;
fs.appendFileSync(root + '/calls', JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.argv[3] === 'status') console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai'}));
else process.exit(3);`, { mode: 0o700 });
    process.env.CLAUDE_BIN = bin;
    fs.writeFileSync(modeFile, 'success'); writeCredential();
    let offline = false;
    let rotate = false;
    const savedFetch = globalThis.fetch;
    globalThis.fetch = async (_input, init) => {
      if (offline) throw new Error('Temporary network failure');
      const token = new Headers(init?.headers).get('authorization');
      if (token !== 'Bearer renewed-access') {
        // Simulates the CLI refreshing the grant on its own next request.
        if (rotate) writeCredential('renewed-access');
        return new Response('{}', { status: 401 });
      }
      return Response.json({ five_hour: { utilization: 37, resets_at: new Date(Date.now() + 3600000).toISOString() } });
    };
    try {
      const { buildUsageQuota } = await import('../lib/usage/quota');
      const index = { scannedAt: new Date().toISOString(), files: {} };
      const expired = await buildUsageQuota(index, { provider: 'claude', refresh: true });
      assert.equal((expired.claude as { authState?: string } | undefined)?.authState, 'unavailable', 'an expired token on a signed-in CLI shows a temporary state');
      assert.equal(fs.readFileSync(credentialFile, 'utf8').includes(oldToken), true, 'quota never rewrites the stored credential');
      const calls = fs.readFileSync(callsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
      assert.equal(calls.some(args => args[1] === 'login' || args[1] === 'logout'), false, 'quota must never run claude auth login/logout');

      rotate = true;
      const first = await buildUsageQuota(index, { provider: 'claude', refresh: true });
      assert(first.claude && !('unavailable' in first.claude));
      assert.equal(first.claude.source, 'live');
      assert.equal(first.claude.primary && 'usedPercent' in first.claude.primary ? first.claude.primary.usedPercent : null, 37);
      offline = true;
      const stale = await buildUsageQuota(index, { provider: 'claude', refresh: true });
      assert(stale.claude && !('unavailable' in stale.claude));
      assert.equal(stale.claude.asOf, first.claude.asOf);
      assert.equal(stale.claude.stale, true, 'Burn retains the actual last reading, explicitly stale, after a temporary failure');
    } finally { globalThis.fetch = savedFetch; }
  }
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-o-static-fixture';
  const fixed = await readClaudeOAuthCredential();
  assert.equal(fixed.source, 'environment');
  assert.equal((await classifyRejectedClaudeCredential(fixed, async () => { throw new Error('environment tokens need no probe'); })).authState, 'reauth_required');
  console.log('Claude OAuth/quota recovery verification passed.');
} finally {
  for (const key of new Set([...Object.keys(previous), ...Object.keys(process.env)])) {
    if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
  }
  fs.rmSync(root, { recursive: true, force: true });
}
