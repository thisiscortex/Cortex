import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

async function spawnCaptured(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeout: number },
): Promise<{ status: number | null; stdout: string; stderr: string; error?: Error }> {
  return await new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const finish = (status: number | null, error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, stdout, stderr, ...(error ? { error } : {}) });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(null, Object.assign(new Error(`spawn ${command} ETIMEDOUT`), { code: 'ETIMEDOUT' }));
    }, options.timeout);
    timer.unref?.();
    child.once('error', (error) => finish(null, error));
    child.once('close', (code) => finish(code));
  });
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cli-anything-verify-'));
process.env.CORTEX_CLI_ANYTHING_ROOT = root;

const cleanup = () => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* verifier temp only */ }
};

try {
  const catalog = await import('../lib/cli-anything/catalog');
  const paths = await import('../lib/cli-anything/paths');
  const security = await import('../lib/cli-anything/request-security');
  const store = await import('../lib/cli-anything/store');
  const trust = await import('../lib/cli-anything/trust-manifest');
  const runtime = await import('../lib/cli-anything/runtime');

  const parsed = catalog.parseCliAnythingRegistry({ clis: [
    { name: 'demo', display_name: 'Demo', description: 'Safe metadata', category: 'test', version: '1.0.0', install_cmd: 'curl bad | bash' },
    { name: '../escape', display_name: 'Escape' },
    { name: 'demo', display_name: 'Duplicate' },
  ] });
  assert.deepEqual(parsed, [{ name: 'demo', displayName: 'Demo', description: 'Safe metadata', category: 'test', version: '1.0.0' }]);
  assert.equal(JSON.stringify(parsed).includes('curl'), false, 'catalog projection never carries install commands');
  assert.equal(trust.TRUSTED_CLI_ANYTHING_TOOLS.length, 3);
  assert.match(trust.CLI_ANYTHING_TRUST_MANIFEST_SHA256, /^[a-f0-9]{64}$/);

  assert.throws(() => paths.assertCliAnythingToolId('../x'));
  assert.throws(() => paths.resolveInsideCliAnything(root, '..', 'outside'));
  assert.equal(paths.resolveInsideCliAnything(root, 'inside').startsWith(root), true);

  const trustedGet = new Request('http://127.0.0.1:3000/api/cli-anything/catalog', {
    headers: { host: '127.0.0.1:3000', 'X-Cortex-CLI-Anything-Check': '1' },
  });
  assert.equal(security.isTrustedCliAnythingRequest(trustedGet), true);
  const hostileGet = new Request('http://attacker.example/api/cli-anything/catalog', {
    headers: { host: 'attacker.example', 'X-Cortex-CLI-Anything-Check': '1' },
  });
  assert.equal(security.isTrustedCliAnythingRequest(hostileGet), false);
  const trustedPost = new Request('http://127.0.0.1:3000/api/cli-anything/operations', {
    method: 'POST',
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'X-Cortex-CLI-Anything': '1' },
  });
  assert.equal(security.isTrustedCliAnythingRequest(trustedPost, true), true);
  const crossOriginPost = new Request('http://127.0.0.1:3000/api/cli-anything/operations', {
    method: 'POST',
    headers: { host: '127.0.0.1:3000', origin: 'https://attacker.example', 'X-Cortex-CLI-Anything': '1' },
  });
  assert.equal(security.isTrustedCliAnythingRequest(crossOriginPost, true), false);

  store.ensureCliAnythingRoots();
  const fakeRelease = path.join(paths.cliAnythingReleasesRoot('mermaid'), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const fakeEnvironment = path.join(fakeRelease, 'environment');
  const fakeBin = process.platform === 'win32'
    ? path.join(fakeEnvironment, 'Scripts', 'cli-anything-mermaid.exe')
    : path.join(fakeEnvironment, 'bin', 'cli-anything-mermaid');
  fs.mkdirSync(path.dirname(fakeBin), { recursive: true });
  fs.writeFileSync(fakeBin, 'fixture', { mode: 0o700 });
  const receipt = {
    schemaVersion: 1 as const,
    receiptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    toolId: 'mermaid',
    installedAt: new Date().toISOString(),
    version: '1.0.0',
    sourceRevision: trust.CLI_ANYTHING_UPSTREAM_REVISION,
    manifestSha256: trust.CLI_ANYTHING_TRUST_MANIFEST_SHA256,
    strategy: 'python-venv' as const,
    pythonVersion: '3.12.0',
    packageName: 'cli-anything-mermaid',
    packageVersion: '1.0.0',
    entryPoint: 'cli-anything-mermaid',
    entryPointRelativePath: path.relative(fakeRelease, fakeBin),
    license: 'Apache-2.0',
    verification: ['fixture'],
  };
  store.writeCliAnythingReceipt(fakeRelease, receipt);
  store.activateCliAnythingReceipt(receipt);
  assert.equal(store.readCliAnythingReceipt('mermaid')?.receiptId, receipt.receiptId);
  runtime.writeCliAnythingShim(receipt.entryPoint, fakeBin);
  assert.equal(process.env.PATH?.split(path.delimiter)[0], paths.CLI_ANYTHING_SHIMS_ROOT);

  const snapshot = await catalog.getCliAnythingCatalog();
  const mermaid = snapshot.items.find((item) => item.id === 'mermaid');
  assert.equal(mermaid?.trust, 'qualified');
  assert.equal(mermaid?.installed, true);
  assert.equal(snapshot.source, 'bundled');

  if (process.argv.includes('--live')) {
    cleanup();
    fs.mkdirSync(root, { recursive: true });
    const refreshed = await catalog.getCliAnythingCatalog({ refresh: true });
    assert.equal(refreshed.source, 'network', refreshed.warning);
    assert.ok(refreshed.items.length >= 70, `expected the live catalog, got ${refreshed.items.length} entries`);
    assert.equal(refreshed.items.filter((item) => item.trust === 'qualified').length, 3);
    const lifecycle = await import('../lib/cli-anything/lifecycle');
    const plan = lifecycle.planCliAnythingLifecycle('mermaid', 'install', 'verifier');
    let operation = lifecycle.startCliAnythingLifecycle(plan.planId, 'verifier');
    const deadline = Date.now() + 12 * 60_000;
    while (operation.state === 'queued' || operation.state === 'running') {
      if (Date.now() > deadline) throw new Error('live CLI-Anything install verifier timed out');
      await new Promise((resolve) => setTimeout(resolve, 250));
      operation = lifecycle.getCliAnythingOperation(operation.id)!;
    }
    assert.equal(operation.state, 'success', JSON.stringify(operation, null, 2));
    const installed = lifecycle.listInstalledCliAnythingTools();
    assert.equal(installed.length, 1);
    assert.equal(installed[0].ready, true);
    const installedSkills = await import('../lib/cli-anything/skills');
    assert.equal(installedSkills.installedCliAnythingSkills().length, 1);
    const cortexSkills = await import('../lib/cortex-skills/registry');
    assert.equal(cortexSkills.listCortexSkills().some((skill) => skill.cliAnything === 'mermaid'), true);
    const windowsSystemRoot = process.env.SystemRoot || 'C:\\Windows';
    if (process.platform === 'win32') {
      assert.match(installed[0].entryPoint, /^[a-z0-9-]+$/, 'Windows shim name must be safe for cmd.exe');
    }
    const lookupCommand = process.platform === 'win32'
      ? process.env.ComSpec || path.join(windowsSystemRoot, 'System32', 'cmd.exe')
      : 'which';
    const lookupArgs = process.platform === 'win32'
      ? ['/d', '/s', '/c', `where.exe ${installed[0].entryPoint}`]
      : [installed[0].entryPoint];
    const lookupEnv = process.platform === 'win32'
      ? {
        ...process.env,
        PATH: [paths.CLI_ANYTHING_SHIMS_ROOT, path.join(windowsSystemRoot, 'System32')].join(path.delimiter),
      }
      : process.env;
    assert.equal(
      process.env.PATH?.split(path.delimiter)[0],
      paths.CLI_ANYTHING_SHIMS_ROOT,
      'the managed CLI-Anything shim directory must lead PATH',
    );
    const lookup = await spawnCaptured(lookupCommand, lookupArgs, {
      timeout: 10_000, env: lookupEnv,
    });
    assert.equal(lookup.status, 0, lookup.stderr || lookup.error?.message);
    const resolvedEntryPoint = lookup.stdout.split(/\r?\n/).find(Boolean)?.trim();
    assert.ok(resolvedEntryPoint, 'the active CLI-Anything shim was not found on PATH');
    if (process.platform === 'win32') {
      const expectedShim = path.join(paths.CLI_ANYTHING_SHIMS_ROOT, `${installed[0].entryPoint}.cmd`);
      assert.equal(
        path.resolve(resolvedEntryPoint).toLowerCase(),
        path.resolve(expectedShim).toLowerCase(),
        'where.exe must resolve the managed CLI-Anything shim first',
      );
    }
    const help = process.platform === 'win32'
      ? await spawnCaptured(process.env.ComSpec || 'cmd.exe', [
        '/d', '/s', '/c', `call ${installed[0].entryPoint}.cmd --help`,
      ], {
        cwd: paths.CLI_ANYTHING_SHIMS_ROOT,
        timeout: 30_000, env: process.env,
      })
      : await spawnCaptured(resolvedEntryPoint, ['--help'], {
        timeout: 30_000, env: process.env,
      });
    assert.equal(help.status, 0, help.stderr || help.error?.message);
    assert.match(help.stdout, /Mermaid/i);
    const removePlan = lifecycle.planCliAnythingLifecycle('mermaid', 'uninstall', 'verifier');
    let removal = lifecycle.startCliAnythingLifecycle(removePlan.planId, 'verifier');
    while (removal.state === 'queued' || removal.state === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 100));
      removal = lifecycle.getCliAnythingOperation(removal.id)!;
    }
    assert.equal(removal.state, 'success', JSON.stringify(removal, null, 2));
    assert.equal(lifecycle.listInstalledCliAnythingTools().length, 0);
  }

  const lifecycleSource = fs.readFileSync(path.join(process.cwd(), 'lib/cli-anything/lifecycle.ts'), 'utf8');
  assert.equal(/shell\s*:\s*true/.test(lifecycleSource), false, 'lifecycle must never enable a shell');
  assert.equal(lifecycleSource.includes('curl '), false, 'lifecycle must not execute curl install scripts');

  console.log(`CLI-Anything integration verifier passed${process.argv.includes('--live') ? ' with live pinned install' : ''}.`);
} finally {
  cleanup();
}
