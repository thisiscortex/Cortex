// A failed Claude turn may raise the sign-in gate only on real evidence: the
// CLI's own authentication-failure signal, or an auth-shaped error confirmed by
// a fresh `claude auth status`. Reply prose that mentions "401" never counts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runClaudeTurn } from '../lib/engines/claude';
import { isClaudeCliLoginRequiredFailure } from '../lib/claude-cli-auth';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

if (process.platform === 'win32') {
  console.log('Claude turn auth-gate verification skipped: the status-probe fixture is a POSIX shebang script.');
  process.exit(0);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-auth-gate-'));
const PROSE = 'The upstream API returned 401 Unauthorized.';

// The turn binary always passes the preflight, then fails the turn per mode.
const turnFixture = createNodeCliFixture(root, 'claude-turn', String.raw`
const args = process.argv.slice(2);
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
if (args[0] === 'auth') { emit({ loggedIn: true }); process.exit(0); }
emit({ type: 'system', session_id: 'fixture-auth-gate' });
const mode = process.env.FIXTURE_TURN;
if (mode === 'prose') {
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: ${JSON.stringify(PROSE)} }] } });
  emit({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 'fixture-auth-gate' });
} else if (mode === 'auth-text') {
  // Auth-shaped failure text without a CLI authentication marker.
  emit({ type: 'result', is_error: true, result: 'API Error: 401 Unauthorized', session_id: 'fixture-auth-gate' });
} else if (mode === 'cli-auth-marker') {
  emit({ type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'API Error: 401 authentication_error' }] } });
  emit({ type: 'result', is_error: true, result: 'API Error: 401 authentication_error', session_id: 'fixture-auth-gate' });
} else {
  emit({ type: 'result', is_error: true, result: 'OAuth token has expired. Please run /login', session_id: 'fixture-auth-gate' });
}
process.exit(1);
`);

// The status probe resolves the CLI through CLAUDE_BIN, so it gets its own binary.
const probe = path.join(root, 'claude-status');
fs.writeFileSync(probe, `#!${process.execPath}\nprocess.stdout.write(JSON.stringify(process.env.FIXTURE_LOGGED_IN === '1' ? { loggedIn: true, authMethod: 'claude.ai' } : { loggedIn: false, authMethod: 'none' }) + '\\n');\nprocess.exit(process.env.FIXTURE_LOGGED_IN === '1' ? 0 : 1);\n`, { mode: 0o700 });
process.env.CLAUDE_BIN = probe;

async function failedTurn(mode: 'prose' | 'auth-text' | 'cli-auth-marker' | 'cli-auth-result'): Promise<unknown> {
  process.env.FIXTURE_TURN = mode;
  const cwd = fs.mkdtempSync(path.join(root, `${mode}-`));
  try {
    await runClaudeTurn({ cwd, prompt: 'fixture', permissionMode: 'full' }, turnFixture);
  } catch (error) {
    return error;
  }
  throw new Error(`Fixture turn "${mode}" unexpectedly succeeded`);
}

try {
  // Signed out first: a negative probe is never cached, a positive one is.
  process.env.FIXTURE_LOGGED_IN = '0';
  const prose = await failedTurn('prose');
  assert.ok(!String((prose as Error).message).includes('401'), 'reply prose must not become the failure text');
  assert.equal(await isClaudeCliLoginRequiredFailure(prose), false, 'prose-only failure must not raise the gate');

  const signedOut = await failedTurn('auth-text');
  assert.equal(await isClaudeCliLoginRequiredFailure(signedOut), true, 'a confirmed sign-out raises the gate');

  process.env.FIXTURE_LOGGED_IN = '1';
  const stillSignedIn = await failedTurn('auth-text');
  assert.equal(await isClaudeCliLoginRequiredFailure(stillSignedIn), false, 'an unmarked auth-shaped error with a signed-in CLI keeps the original error');

  // `auth status` only reads stored credentials, so a dead token still probes as
  // signed in; the CLI's own authentication signal must raise the gate anyway.
  for (const mode of ['cli-auth-marker', 'cli-auth-result'] as const) {
    const dead = await failedTurn(mode);
    assert.equal((dead as { code?: unknown }).code, 'CLAUDE_CLI_LOGIN_REQUIRED', `${mode} carries the login-required code`);
    assert.equal(await isClaudeCliLoginRequiredFailure(dead), true, `${mode} raises the gate despite a signed-in probe`);
  }

  assert.equal(
    await isClaudeCliLoginRequiredFailure({ code: 'CLAUDE_CLI_LOGIN_REQUIRED' }),
    true,
    'a failed preflight is trusted without another probe',
  );
  console.log('Claude turn auth-gate verification passed: prose ignored, sign-out confirmed, signed-in error kept, CLI auth failures and preflight trusted.');
} finally {
  await removeVerifierTempDir(root);
}
