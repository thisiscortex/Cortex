import { spawnSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

// End-to-end verification of the Windows half of lib/postiz-shell.ts.
//
// verify-postiz-appstore.ts asserts the *shape* of both dialects from any host.
// This one actually executes the generated PowerShell against a stub `docker`
// on PATH, which is the only way to prove the parts that a string assertion
// cannot: that the scripts parse, that `$LASTEXITCODE` propagation really stops
// a failed pull from reporting a successful install, that the compose CLI
// fallback picks the right executable, and that the port preflight fires
// against a socket that is genuinely bound.
//
// Docker Desktop is never required — the stub answers `info`, `compose version`,
// `pull`, `up` and `down`, and can be told to fail any one of them.
//
// Runs only on Windows; on other platforms it reports a skip and exits 0.

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

if (process.platform !== 'win32') {
  console.log('SKIP: verify-postiz-windows only runs on Windows.');
  process.exit(0);
}

const shell = await import('../lib/postiz-shell');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-postiz-windows-'));
const stubDir = path.join(root, 'stub-bin');
const workDir = path.join(root, 'postiz');
const callLog = path.join(root, 'docker-calls.log');

// PowerShell must stay reachable no matter what the host PATH looks like, but
// nothing else on it may leak in — a real Docker on the tester's machine would
// otherwise mask the "Docker is missing" case.
const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const BASE_PATH = [system32, path.join(system32, 'WindowsPowerShell', 'v1.0')].join(';');
const STUBBED_PATH = [stubDir, BASE_PATH].join(';');

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  calls: string[];
}

/** Run one generated script through the same invocation the installer uses. */
function runScript(script: string, options: { pathValue: string; fail?: string[] } = { pathValue: STUBBED_PATH }): RunResult {
  fs.writeFileSync(callLog, '');
  const { command, args } = shell.postizShellInvocation(script, 'windows');
  const result = spawnSync(command, args, {
    cwd: workDir,
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
    env: {
      ...process.env,
      Path: options.pathValue,
      PATH: options.pathValue,
      STUB_DOCKER_LOG: callLog,
      STUB_DOCKER_FAIL: (options.fail || []).join(','),
    },
  });
  if (result.error) throw result.error;
  const calls = fs.readFileSync(callLog, 'utf8').split(/\r?\n/).filter(Boolean);
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', calls };
}

/** Assert markers appear, in this order, in the script's stdout. */
function assertOrder(stdout: string, markers: string[], label: string): void {
  let cursor = -1;
  for (const marker of markers) {
    const at = stdout.indexOf(marker, cursor + 1);
    assert(at > cursor, `${label}: expected marker out of order or missing: ${marker}\n${stdout}`);
    cursor = at;
  }
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The launch-script tests below run Start-Process against a real copy of
// hostname.exe; Windows can hold a brief handle on it after the process
// exits, so every removal of that file/tree gets a few retries instead of
// racing it.
function rmWithRetry(target: string): void {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 9) throw error;
      sleepSync(300);
    }
  }
}

function listenOn(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (typeof address === 'string' || !address) {
        reject(new Error('could not bind a probe port'));
        return;
      }
      resolve({
        port: address.port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

try {
  fs.mkdirSync(stubDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, 'postiz.env'), 'POSTIZ_PORT=4300\n');

  // ── The stub `docker` ────────────────────────────────────────────────────
  // A .cmd so PowerShell's Get-Command and `&` resolve it exactly like the real
  // CLI. It records every invocation and honours STUB_DOCKER_FAIL.
  fs.writeFileSync(path.join(stubDir, 'docker-stub.mjs'), `import fs from 'fs';
const args = process.argv.slice(2);
if (process.env.STUB_DOCKER_LOG) fs.appendFileSync(process.env.STUB_DOCKER_LOG, args.join(' ') + '\\n');
const fail = (process.env.STUB_DOCKER_FAIL || '').split(',').filter(Boolean);
if (fail.some((token) => args.includes(token))) {
  process.stderr.write('stub docker: forced failure\\n');
  process.exit(1);
}
if (args[0] === 'info') { process.stdout.write('Server Version: stub\\n'); process.exit(0); }
if (args.includes('pull')) { process.stdout.write('Pulled\\n'); process.exit(0); }
if (args.includes('up')) { process.stdout.write('Started\\n'); process.exit(0); }
if (args.includes('down')) { process.stdout.write('Removed\\n'); process.exit(0); }
process.stdout.write('Docker Compose version v2.0.0-stub\\n');
process.exit(0);
`);
  fs.writeFileSync(
    path.join(stubDir, 'docker.cmd'),
    `@echo off\r\n"${process.execPath}" "${path.join(stubDir, 'docker-stub.mjs')}" %*\r\n`,
  );

  // Every Windows script now falls back to a well-known install path when
  // `docker` isn't on PATH (see windowsResolveDockerCliSnippet in
  // postiz-shell.ts) — real Docker Desktop installs there, so a machine that
  // genuinely has Docker installed would silently defeat a "Docker is
  // missing" test built only by removing the stub from PATH. These two
  // throwaway paths keep that scenario deterministic regardless of what's
  // really installed on the machine running this verifier:
  //   - MISSING_DOCKER_FALLBACK never exists → the fallback finds nothing,
  //     matching pre-fallback "truly missing" behavior exactly.
  //   - STUB_DOCKER_FALLBACK holds a copy of the same stub `docker.cmd`,
  //     used by the dedicated fallback-discovery test below.
  const MISSING_DOCKER_FALLBACK = path.join(root, 'no-such-fallback', 'docker.exe');
  const fallbackBinDir = path.join(root, 'fallback-program-files', 'Docker', 'Docker', 'resources', 'bin');
  fs.mkdirSync(fallbackBinDir, { recursive: true });
  const STUB_DOCKER_FALLBACK = path.join(fallbackBinDir, 'docker.cmd');
  // The copy's content still points at the original docker-stub.mjs — only the
  // resolvable location (what Test-Path/`&` sees) needs to differ.
  fs.copyFileSync(path.join(stubDir, 'docker.cmd'), STUB_DOCKER_FALLBACK);

  // ── 1. Every generated script is valid PowerShell ────────────────────────
  const scripts: Record<string, string> = {
    probe: shell.postizDockerProbeScript('windows', MISSING_DOCKER_FALLBACK),
    install: shell.postizInstallScript(4300, 'windows', MISSING_DOCKER_FALLBACK),
    uninstall: shell.postizUninstallScript('windows', MISSING_DOCKER_FALLBACK),
    restart: shell.postizRestartScript('windows', MISSING_DOCKER_FALLBACK),
    dockerLaunch: shell.postizDockerLaunchScript('windows'),
  };
  for (const [name, script] of Object.entries(scripts)) {
    const file = path.join(root, `${name}.ps1`);
    fs.writeFileSync(file, script);
    const parsed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      '$parseErrors = $null',
      `[System.Management.Automation.Language.Parser]::ParseFile('${file}', [ref]$null, [ref]$parseErrors) | Out-Null`,
      'if ($parseErrors.Count -gt 0) { $parseErrors | ForEach-Object { Write-Output $_.Message }; exit 1 }',
    ].join('\n')], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
    assert(parsed.status === 0, `${name} script is not valid PowerShell:\n${parsed.stdout}${parsed.stderr}`);
  }

  // ── 2. The Docker probe reaches all four outcomes ────────────────────────
  const probe = scripts.probe;
  assert(
    runScript(probe, { pathValue: BASE_PATH }).stdout.includes(shell.POSTIZ_DOCKER_PROBE.missing),
    'probe did not report a missing Docker',
  );
  assert(
    runScript(probe, { pathValue: STUBBED_PATH, fail: ['info'] }).stdout.includes(shell.POSTIZ_DOCKER_PROBE.stopped),
    'probe did not report a stopped Docker engine',
  );
  assert(
    runScript(probe, { pathValue: STUBBED_PATH, fail: ['version'] }).stdout.includes(shell.POSTIZ_DOCKER_PROBE.composeMissing),
    'probe did not report a missing Docker Compose',
  );
  const probeOk = runScript(probe);
  assert(probeOk.stdout.includes(shell.POSTIZ_DOCKER_PROBE.ok), 'probe did not report a healthy Docker');

  // The installer's own preflight must translate each of those into guidance.
  const installer = await import('../lib/postiz-installer');
  assert(installer.postizDockerPreflightError(probeOk.stdout) === null, 'a healthy probe was rejected by the preflight');
  assert(
    installer.postizDockerPreflightError(runScript(probe, { pathValue: BASE_PATH }).stdout)?.includes('not installed'),
    'a missing Docker did not produce install guidance',
  );

  // ── 2b. Docker CLI PATH-staleness fallback ────────────────────────────────
  // A user who installs Docker Desktop while Cortex is already running gets a
  // `docker` that genuinely exists on disk but isn't on this already-running
  // process's PATH (Windows only refreshes PATH for new processes). The probe
  // must find it via the well-known install-location fallback instead of
  // reporting Docker missing.
  const probeViaFallback = shell.postizDockerProbeScript('windows', STUB_DOCKER_FALLBACK);
  const fallbackOk = runScript(probeViaFallback, { pathValue: BASE_PATH });
  assert(
    fallbackOk.stdout.includes(shell.POSTIZ_DOCKER_PROBE.ok),
    `probe did not fall back to the well-known install location when docker was off PATH:\n${fallbackOk.stdout}${fallbackOk.stderr}`,
  );
  // PATH resolution still wins when both are available — the fallback must
  // not shadow a real, possibly customized PATH install.
  const pathWins = runScript(shell.postizDockerProbeScript('windows', MISSING_DOCKER_FALLBACK), { pathValue: STUBBED_PATH });
  assert(pathWins.stdout.includes(shell.POSTIZ_DOCKER_PROBE.ok), 'a PATH-resolvable docker must not be shadowed by fallback resolution');
  // "Missing" (asserted in section 2 above, via `probe`) already covers
  // neither-PATH-nor-fallback, since `probe` was generated with
  // MISSING_DOCKER_FALLBACK.

  // ── 3. Install: markers in order, compose called correctly, exit 0 ───────
  const install = runScript(scripts.install);
  assert(install.status === 0, `install script failed:\n${install.stdout}\n${install.stderr}`);
  assertOrder(install.stdout, [
    '[Cortex] Checking Docker.',
    '[Cortex] Pulling Postiz images.',
    'Pulled',
    '[Cortex] Starting Postiz stack.',
    'Started',
    '[Cortex] Postiz stack started.',
  ], 'install');
  assert(
    install.calls.includes('compose --env-file postiz.env pull'),
    `install did not pull through compose: ${JSON.stringify(install.calls)}`,
  );
  assert(
    install.calls.includes('compose --env-file postiz.env up -d'),
    `install did not start the stack: ${JSON.stringify(install.calls)}`,
  );

  // ── 4. A failing step must fail the whole install ────────────────────────
  const failedPull = runScript(scripts.install, { pathValue: STUBBED_PATH, fail: ['pull'] });
  assert(failedPull.status !== 0, 'a failed image pull was reported as a successful install');
  assert(!failedPull.stdout.includes('[Cortex] Postiz stack started.'), 'a failed pull still claimed the stack started');
  assert(!failedPull.calls.some((call) => call.includes('up -d')), 'the stack was started despite a failed pull');

  const failedUp = runScript(scripts.install, { pathValue: STUBBED_PATH, fail: ['up'] });
  assert(failedUp.status !== 0, 'a failed `compose up` was reported as a successful install');
  assert(!failedUp.stdout.includes('[Cortex] Postiz stack started.'), 'a failed `compose up` still claimed the stack started');

  // ── 5. Missing Docker / Compose fails before touching the stack ──────────
  const noDocker = runScript(scripts.install, { pathValue: BASE_PATH });
  assert(noDocker.status !== 0, 'install succeeded without Docker');
  assert(noDocker.stderr.includes('Install Docker Desktop'), `install did not give Docker Desktop guidance:\n${noDocker.stderr}`);
  assert(noDocker.calls.length === 0, 'install reached the compose stage without Docker');

  const stoppedEngine = runScript(scripts.install, { pathValue: STUBBED_PATH, fail: ['info'] });
  assert(stoppedEngine.status !== 0, 'install succeeded against a stopped Docker engine');
  assert(stoppedEngine.stderr.includes('Start Docker Desktop'), 'install did not tell the user to start Docker Desktop');

  const noCompose = runScript(scripts.install, { pathValue: STUBBED_PATH, fail: ['version'] });
  assert(noCompose.status !== 0, 'install succeeded without Docker Compose');
  assert(noCompose.stderr.includes('Docker Compose is required'), 'install did not report the missing Compose CLI');

  // ── 6. Port preflight fires against a genuinely bound socket ─────────────
  const listener = await listenOn();
  try {
    const clash = runScript(shell.postizInstallScript(listener.port, 'windows'));
    assert(clash.status !== 0, `install ignored a port already in use (${listener.port})`);
    assert(
      clash.stderr.includes(`Port ${listener.port} is already in use`),
      `install did not name the busy port:\n${clash.stderr}`,
    );
    assert(!clash.calls.some((call) => call.includes('pull')), 'install pulled images despite the port clash');
  } finally {
    await listener.close();
  }
  // …and stays out of the way when the port is free.
  const freePort = await listenOn();
  const chosen = freePort.port;
  await freePort.close();
  const clear = runScript(shell.postizInstallScript(chosen, 'windows'));
  assert(clear.status === 0, `install failed on a free port:\n${clear.stderr}`);

  // ── 7. Uninstall stops the stack, and is a no-op without Docker ──────────
  const uninstall = runScript(scripts.uninstall);
  assert(uninstall.status === 0, `uninstall failed:\n${uninstall.stderr}`);
  assertOrder(uninstall.stdout, ['[Cortex] Stopping Postiz stack.', '[Cortex] Postiz stack stopped.'], 'uninstall');
  assert(
    uninstall.calls.includes('compose --env-file postiz.env down -v --remove-orphans'),
    `uninstall did not bring the stack down: ${JSON.stringify(uninstall.calls)}`,
  );
  assert(
    uninstall.calls.every((call) => !call.startsWith('compose') || call.includes(' -v')),
    'uninstall must destroy the named volumes so no Postiz data survives',
  );

  const uninstallNoDocker = runScript(scripts.uninstall, { pathValue: BASE_PATH });
  assert(uninstallNoDocker.status === 0, 'uninstall failed when Docker was already gone');
  assert(uninstallNoDocker.stdout.includes('[Cortex] Postiz stack stopped.'), 'uninstall did not finish without Docker');

  // ── 8. Restart recreates the stack and propagates failure ────────────────
  const restart = runScript(scripts.restart);
  assert(restart.status === 0, `restart failed:\n${restart.stderr}`);
  assert(
    restart.calls.includes('compose --env-file postiz.env up -d'),
    `restart did not recreate the stack: ${JSON.stringify(restart.calls)}`,
  );
  const restartNoCompose = runScript(scripts.restart, { pathValue: BASE_PATH });
  assert(restartNoCompose.status !== 0, 'restart succeeded without Docker Compose');

  // ── 9. Docker install has no Windows auto-install path ───────────────────
  // postizDockerInstallScript/postizDockerProviderProbeScript no longer accept
  // a target — Windows has nothing to run here at all; the Store card only
  // opens docker.com. Verified statically in verify-postiz-appstore.ts.
  assert(installer.isPostizDockerAutoInstallSupported() === false, 'Docker auto-install must not be offered on Windows');
  const installBlocked = installer.startPostizDockerInstall();
  assert(installBlocked.ok === false, 'startPostizDockerInstall must refuse to run on Windows');
  assert(
    installBlocked.error?.includes('only available on macOS'),
    `Windows install-refusal message not actionable: ${installBlocked.error}`,
  );

  // ── 10. Docker launch script (the "Start Docker" button's path) ──────────
  // Launching an already-installed, merely stopped Docker Desktop needs no
  // install and no elevation, so it stays supported on Windows even though
  // auto-install does not.
  assert(installer.isPostizDockerLaunchSupported() === true, 'Docker launch must stay supported on Windows');
  const fakeExe = path.join(root, 'fake-program-files', 'Docker', 'Docker', 'Docker Desktop.exe');
  const dockerLaunchToFakeExe = shell.postizDockerLaunchScript('windows', fakeExe);

  fs.mkdirSync(path.dirname(fakeExe), { recursive: true });
  // A real, harmless, near-instant executable — not a text placeholder.
  // Start-Process on a non-PE file makes Windows attempt shell-verb
  // resolution on it (briefly locking the file, sometimes surfacing an "Open
  // With" prompt), which is exactly the flakiness this test must not have.
  fs.copyFileSync(path.join(system32, 'hostname.exe'), fakeExe);
  const launchExeExists = runScript(dockerLaunchToFakeExe, { pathValue: BASE_PATH });
  assert(!launchExeExists.stderr.includes('not installed'), `Docker launch reported missing when the exe exists:\n${launchExeExists.stderr}`);

  rmWithRetry(fakeExe);
  const launchNoExe = runScript(dockerLaunchToFakeExe, { pathValue: BASE_PATH });
  assert(launchNoExe.status !== 0, 'Docker launch succeeded with no Docker Desktop.exe on disk');
  assert(launchNoExe.stderr.includes('not installed'), `Docker launch did not explain the missing exe:\n${launchNoExe.stderr}`);

  console.log('OK: postiz Windows install path verified (PowerShell parse, Docker probe, Compose install/uninstall/restart, Docker launch, no Windows auto-install, exit codes, port preflight).');
} finally {
  rmWithRetry(root);
}
