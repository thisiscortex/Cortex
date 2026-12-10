import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GET, POST } from '../app/api/cli-updates/route';
import {
  CliUpdateRequestError,
  getInstalledCliInfo,
  compareCliVersions,
  installerCliUpdateLockHeld,
  isCliUpdateRunningForProvider,
  parseCliVersion,
  redactCliUpdateOutput,
  startCliUpdate,
} from '../lib/cli-update-manager';
import {
  KIMI_INSTALL_PS1_URL,
  KIMI_INSTALL_SH_URL,
  kimiCliInstallCommand,
  kimiCliUpdateCommand,
} from '../lib/kimi-cli-installer';
import { findMuseCodeBin, museCliInstallCommand, museWindowsNativeBinary } from '../lib/meta-model-api/muse-code-cli';
import { CORTEX_DATA_DIR, findExistingUvBin } from '../lib/paths';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';

function expectRequestError(error: unknown, code: string): void {
  assert.ok(error instanceof CliUpdateRequestError, `expected CliUpdateRequestError, got ${String(error)}`);
  assert.equal(error.code, code);
}

async function expectRejected(operation: Promise<unknown>, code: string): Promise<void> {
  try {
    await operation;
    assert.fail(`expected ${code}`);
  } catch (error) {
    expectRequestError(error, code);
  }
}

async function main(): Promise<void> {
  // Version checks must be conservative: malformed text is unknown, not "up to date".
  assert.equal(parseCliVersion('Claude Code 1.2.3 (stable)'), '1.2.3');
  assert.equal(parseCliVersion('grok 2026.07.15-alpha.1'), '2026.07.15-alpha.1');
  assert.equal(parseCliVersion('no usable version here'), null);
  assert.equal(compareCliVersions('1.2.3', '1.2.4'), 1);
  assert.equal(compareCliVersions('1.2.4', '1.2.3'), -1);
  assert.equal(compareCliVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareCliVersions('1.2.3-alpha.1', '1.2.3-alpha.2'), 1);
  assert.equal(compareCliVersions('1.2.3-alpha.2', '1.2.3'), 1);
  assert.equal(compareCliVersions('1.2.3', '1.2.3-alpha.2'), -1);
  assert.equal(compareCliVersions('vendor-build', '1.2.3'), null);
  const redacted = redactCliUpdateOutput('Authorization: Bearer secret-token\nBearer another-secret\napi_key=third-secret\nGROK_DEPLOYMENT_KEY=fourth-secret\n{"api_key":"fifth-secret","token":"sixth-secret"}');
  assert.ok(!redacted.includes('secret'), 'CLI update output must not retain credentials');

  // A first Kimi install must bootstrap uv itself. Packaged Electron does not
  // inherit a login-shell PATH, so spawning a bare `uv` here regresses to ENOENT.
  const kimiMacInstall = kimiCliInstallCommand('darwin');
  assert.equal(kimiMacInstall.command, '/bin/bash');
  assert.ok(kimiMacInstall.args.join(' ').includes(KIMI_INSTALL_SH_URL));
  assert.ok(!kimiMacInstall.args.join(' ').includes('uv tool install'));
  assert.deepEqual(
    kimiCliUpdateCommand('darwin', '/Users/test/.local/bin/uv'),
    {
      command: '/Users/test/.local/bin/uv',
      args: ['tool', 'upgrade', 'kimi-cli', '--no-cache'],
    },
  );
  assert.deepEqual(kimiCliUpdateCommand('darwin', null), kimiMacInstall);
  const previousUvBin = process.env.UV_BIN;
  process.env.UV_BIN = path.join(os.tmpdir(), 'cortex-missing-uv');
  try {
    assert.equal(findExistingUvBin(), null);
    assert.deepEqual(kimiCliUpdateCommand('darwin'), kimiMacInstall);
  } finally {
    if (previousUvBin === undefined) delete process.env.UV_BIN;
    else process.env.UV_BIN = previousUvBin;
  }
  const kimiWindowsInstall = kimiCliInstallCommand('win32');
  assert.equal(kimiWindowsInstall.command, 'powershell.exe');
  assert.ok(kimiWindowsInstall.args.join(' ').includes(KIMI_INSTALL_PS1_URL));
  for (const file of ['components/SessionsApp.tsx', 'lib/kimi-cli-auth.ts']) {
    const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    assert.ok(!source.includes('Installing Kimi Code CLI with uv'), `${file} still exposes the missing-uv flow`);
  }

  const museUnix = museCliInstallCommand('darwin');
  assert.equal(museUnix.command, '/bin/bash');
  assert(museUnix.args.join(' ').includes('https://dev.meta.ai/install.sh'));
  assert.equal(museUnix.extraEnv.MUSE_NO_MODIFY_PATH, '1');
  assert(museCliInstallCommand('win32').args.join(' ').includes('https://dev.meta.ai/install.ps1'));
  const museFixture = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-cli-check-'));
  const oldMuseBin = process.env.MUSE_BIN;
  try {
    process.env.MUSE_BIN = path.join(museFixture, 'missing');
    assert.equal(findMuseCodeBin(), null, 'an explicit missing override must not fall through to the real CLI');
    await expectRejected(startCliUpdate('meta', 'install'), 'cli_externally_managed');
    const activeMeta = registerActiveTurn({ turnId: 'verify-cli-meta', provider: 'meta' });
    try { await expectRejected(startCliUpdate('meta', 'install'), 'provider_turn_active'); }
    finally { unregisterActiveTurn(activeMeta.turnId); }
    fs.writeFileSync(path.join(museFixture, '.muse-version'), '1.4.1-R4503.1');
    const native = path.join(museFixture, 'muse-bin-1.4.1-R4503.1.exe');
    fs.writeFileSync(native, 'fixture');
    assert.equal(museWindowsNativeBinary(museFixture), native, 'resolve the official Windows installer without PATH refresh or spawning a .cmd as an executable');
    fs.writeFileSync(path.join(museFixture, '.muse-version'), '../outside');
    assert.equal(museWindowsNativeBinary(museFixture), null);
  } finally {
    if (oldMuseBin === undefined) delete process.env.MUSE_BIN; else process.env.MUSE_BIN = oldMuseBin;
    fs.rmSync(museFixture, { recursive: true, force: true });
  }

  if (process.platform !== 'win32') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-linked-home-'));
    const originalHome = process.env.HOME;
    const originalMuseBin = process.env.MUSE_BIN;
    try {
      const home = path.join(root, 'real-home');
      const alias = path.join(root, 'linked-home');
      fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
      fs.symlinkSync(home, alias);
      fs.writeFileSync(path.join(home, '.local', 'bin', 'muse'), '#!/bin/sh\necho "muse 1.4.1"\n', { mode: 0o755 });
      process.env.HOME = alias;
      delete process.env.MUSE_BIN;
      const installed = await getInstalledCliInfo('meta');
      assert.equal(installed.installed, true);
      assert.equal(installed.provenance, 'managed', 'a symlinked home / macOS /var alias must not turn an official installation into an external CLI');
      assert.equal(installed.updateSupported, true);
      process.env.MUSE_BIN = 'muse';
      assert.equal((await getInstalledCliInfo('meta')).installed, false, 'invalid relative override must not probe an unrelated PATH executable');
    } finally {
      if (originalHome === undefined) delete process.env.HOME; else process.env.HOME = originalHome;
      if (originalMuseBin === undefined) delete process.env.MUSE_BIN; else process.env.MUSE_BIN = originalMuseBin;
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  // The route rejects malformed/unsupported input before any provider command runs.
  const badAction = await POST(new Request('http://localhost/api/cli-updates', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cortex-cli-update': '1',
      origin: 'http://localhost',
      host: 'localhost',
    },
    body: JSON.stringify({ action: 'replace-everything', provider: 'claude' }),
  }));
  assert.equal(badAction.status, 400);
  const badProvider = await POST(new Request('http://localhost/api/cli-updates', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cortex-cli-update': '1',
      origin: 'http://localhost',
      host: 'localhost',
    },
    body: JSON.stringify({ action: 'update', provider: 'not-a-provider' }),
  }));
  assert.equal(badProvider.status, 400);

  // A loopback URL alone is not a browser CSRF boundary. Mutation requires the
  // intent header plus an exact same-origin signal based on the raw loopback
  // Host, before its JSON is interpreted. Next may canonicalize req.url from
  // 127.0.0.1 to localhost, so req.url itself must not drive this comparison.
  const crossSite = await POST(new Request('http://localhost/api/cli-updates', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://example.test' },
    body: JSON.stringify({ action: 'update', provider: 'claude' }),
  }));
  assert.equal(crossSite.status, 403);
  const nextCanonicalizedLoopback = await POST(new Request('http://localhost:3100/api/cli-updates', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cortex-cli-update': '1',
      origin: 'http://127.0.0.1:3100',
      host: '127.0.0.1:3100',
    },
    body: JSON.stringify({ action: 'replace-everything', provider: 'claude' }),
  }));
  assert.equal(nextCanonicalizedLoopback.status, 400);
  const mismatchedLoopbackOrigin = await POST(new Request('http://localhost:3100/api/cli-updates', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cortex-cli-update': '1',
      origin: 'http://localhost:3100',
      host: '127.0.0.1:3100',
    },
    body: JSON.stringify({ action: 'replace-everything', provider: 'claude' }),
  }));
  assert.equal(mismatchedLoopbackOrigin.status, 403);
  const unsolicitedRefresh = await GET(new Request('http://localhost/api/cli-updates?refresh=1'));
  assert.equal(unsolicitedRefresh.status, 403);
  const reboundHost = await POST(new Request('http://attacker.example/api/cli-updates', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cortex-cli-update': '1',
      origin: 'http://attacker.example',
    },
    body: JSON.stringify({ action: 'update', provider: 'claude' }),
  }));
  assert.equal(reboundHost.status, 403);
  const forgedHostRead = await GET(new Request('http://127.0.0.1/api/cli-updates?operation=x', {
    headers: {
      host: 'attacker.example',
      'x-cortex-cli-check': '1',
    },
  }));
  assert.equal(forgedHostRead.status, 403);
  const trustedUnknownOperation = await GET(new Request('http://localhost/api/cli-updates?operation=x', {
    headers: {
      host: 'localhost',
      'x-cortex-cli-check': '1',
    },
  }));
  assert.equal(trustedUnknownOperation.status, 404);

  // An active provider turn is an absolute block: no version probe or updater
  // should start while its executable may be running.
  const activeTurn = registerActiveTurn({ turnId: 'verify-cli-updates-active-turn', provider: 'codex' });
  try {
    await expectRejected(startCliUpdate('codex', 'update'), 'provider_turn_active');
  } finally {
    activeTurn.finish('completed');
    unregisterActiveTurn(activeTurn.turnId);
  }

  // Local-model turns launch an isolated Codex app-server, so a Codex binary
  // replacement is blocked for them too.
  const localTurn = registerActiveTurn({ turnId: 'verify-cli-updates-local-turn', provider: 'local' });
  try {
    await expectRejected(startCliUpdate('codex', 'update'), 'provider_turn_active');
  } finally {
    localTurn.finish('completed');
    unregisterActiveTurn(localTurn.turnId);
  }

  // An explicit override is user-owned. A real executable fixture proves the
  // manager reaches provenance protection rather than treating an override as
  // merely missing, and its marker makes accidental mutation detectable.
  if (process.platform !== 'win32') {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cli-update-'));
    const fakeClaude = path.join(temp, 'claude');
    const marker = path.join(temp, 'mutated');
    fs.writeFileSync(fakeClaude, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then echo "Claude Code 1.2.3"; exit 0; fi',
      `touch ${JSON.stringify(marker)}`,
      'exit 99',
      '',
    ].join('\n'), { mode: 0o700 });
    const previous = process.env.CLAUDE_BIN;
    process.env.CLAUDE_BIN = fakeClaude;
    try {
      await expectRejected(startCliUpdate('claude', 'update'), 'cli_externally_managed');
      assert.equal(fs.existsSync(marker), false, 'Cortex must not execute an overridden CLI updater');
    } finally {
      if (previous === undefined) delete process.env.CLAUDE_BIN;
      else process.env.CLAUDE_BIN = previous;
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }

  // A missing explicit override is still user-owned: do not turn a typo or a
  // temporarily unavailable custom path into an installer mutation.
  const previousMissingOverride = process.env.CLAUDE_BIN;
  process.env.CLAUDE_BIN = path.join(os.tmpdir(), 'cortex-cli-update-missing-override');
  try {
    await expectRejected(startCliUpdate('claude', 'install'), 'cli_externally_managed');
  } finally {
    if (previousMissingOverride === undefined) delete process.env.CLAUDE_BIN;
    else process.env.CLAUDE_BIN = previousMissingOverride;
  }

  // Keep the installer policy visible to a focused verifier: all four provider
  // steps and override guards must remain in the public installer source.
  const installer = fs.readFileSync(path.join(process.cwd(), 'install.sh'), 'utf8');
  for (const token of [
    'update_claude_cli', 'update_codex_cli', 'update_agy_cli', 'update_grok_cli',
    'CLAUDE_BIN', 'CODEX_BIN', 'AGY_BIN', 'GROK_BIN', 'KIMI_BIN', 'UV_BIN',
    '@xai-official/grok@latest', 'GROK_BIN_DIR', 'GROK_HOME',
  ]) {
    assert.ok(installer.includes(token), `install.sh is missing ${token}`);
  }
  // The installer updates the CLIs from its own process while the app is live,
  // so the shared lock directory is the only thing standing between a vendor
  // installer and a turn that starts mid-swap. Exercise its whole lifecycle.
  const lockDir = path.join(CORTEX_DATA_DIR, 'cli-update-locks');
  if (fs.existsSync(lockDir)) {
    console.log('cli-update-locks exists (an installer may be running) — skipping the lock lifecycle check.');
  } else {
    const lockFile = path.join(lockDir, 'claude');
    try {
      fs.mkdirSync(lockDir, { recursive: true });
      assert.equal(installerCliUpdateLockHeld('claude'), false, 'an empty lock directory must not block anything');

      // A live installer blocks new turns on that provider, and only that one.
      fs.writeFileSync(lockFile, `${process.pid}\n`);
      assert.equal(isCliUpdateRunningForProvider('claude'), true, 'a held installer lock must block its provider');
      assert.equal(isCliUpdateRunningForProvider('codex'), false, 'an installer lock must not block other providers');
      await expectRejected(startCliUpdate('claude', 'update'), 'cli_update_in_progress');

      // The composer reads the same fact through this route, which must stay
      // Cortex-only and must never reach a vendor while a conversation polls it.
      const busy = await GET(new Request('http://localhost/api/cli-updates?busy=1', {
        headers: { host: 'localhost', 'x-cortex-cli-check': '1' },
      }));
      assert.equal(busy.status, 200);
      assert.deepEqual((await busy.json()).busy, ['claude'], 'busy=1 must report the locked provider');
      const untrustedBusy = await GET(new Request('http://localhost/api/cli-updates?busy=1'));
      assert.equal(untrustedBusy.status, 403, 'busy=1 must still require the Cortex intent header');

      // A crashed installer must not block chat forever.
      fs.writeFileSync(lockFile, '2147483646\n');
      assert.equal(installerCliUpdateLockHeld('claude'), false, 'a lock whose process is gone must be ignored');

      // With no readable pid the file age is the only evidence left.
      fs.writeFileSync(lockFile, '\n');
      assert.equal(installerCliUpdateLockHeld('claude'), true, 'a fresh pid-less lock still counts');
      const stale = new Date(Date.now() - 20 * 60 * 1000);
      fs.utimesSync(lockFile, stale, stale);
      assert.equal(installerCliUpdateLockHeld('claude'), false, 'a stale pid-less lock must be ignored');
    } finally {
      fs.rmSync(lockDir, { recursive: true, force: true });
    }
  }

  // install.sh must take the lock before touching a CLI and must skip a CLI
  // that is already running, in that order. install.ps1 does not participate in
  // this interlock yet, so nothing is asserted about it here.
  for (const token of [
    'release_cli_update_locks', 'cli_provider_is_running', 'run_guarded_cli_update claude',
    'run_guarded_cli_update codex', 'run_guarded_cli_update antigravity', 'run_guarded_cli_update grok',
  ]) {
    assert.ok(installer.includes(token), `install.sh is missing the CLI update guard ${token}`);
  }

  // The app update flow owns the provider CLIs: a self-update must run the
  // same managed updaters, not skip them back to a separate manual surface.
  assert.ok(
    !installer.includes('skipped during app self-update'),
    'install.sh must not skip provider CLI updates during an app self-update',
  );
  assert.ok(
    installer.includes('"$updater" || warn'),
    'install.sh must run each CLI updater guarded so one CLI failure cannot abort the update',
  );

  // Progress is the highest matched phase, so the group marker printed before
  // the per-CLI steps has to stay below them or they would never be shown.
  const updaterSource = fs.readFileSync(path.join(process.cwd(), 'lib/app-updater.ts'), 'utf8');
  const phaseProgress = (match: string): number => {
    const found = updaterSource.match(new RegExp(`match: '${match}', progress: (\\d+)`));
    assert.ok(found, `lib/app-updater.ts is missing the ${match} phase`);
    return Number(found![1]);
  };
  for (const cliPhase of ['Claude CLI', 'Codex CLI', 'Antigravity CLI', 'Grok CLI']) {
    assert.ok(
      phaseProgress('Provider CLI updates') < phaseProgress(cliPhase),
      `the Provider CLI updates phase must sort below ${cliPhase}`,
    );
  }

  for (const file of ['setup.command', 'install.ps1', 'setup.ps1']) {
    const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
    for (const token of ['KIMI_BIN', 'KIMI_SHARE_DIR', 'UV_BIN']) {
      assert.ok(source.includes(token), `${file} is missing preserved ${token}`);
    }
  }

  console.log('CLI update verification passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
