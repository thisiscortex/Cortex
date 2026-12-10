import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createHash } from 'node:crypto';
import {
  applyDockerHostFallback,
  resolveDockerHostFallback,
  applyDockerCliPathFallback,
  type DockerHostDeps,
} from '../lib/appstore/docker-host';
import {
  createDockerAutostart,
  DOCKER_AUTOSTART_COOLDOWN_MS,
  DOCKER_ENGINE_TIMEOUT_MESSAGE,
  type DockerAutostartDeps,
} from '../lib/appstore/docker-autostart';

/**
 * The Store starts a stopped Docker Desktop by itself and retries what the user
 * asked for. What must hold: one launch per wait, a timeout that ends in a
 * message, and no launch-retry loop when the retry reports Docker stopped again.
 */

function harness(overrides: Partial<DockerAutostartDeps> = {}) {
  let clock = 0;
  const calls = { launch: 0, probe: 0 };
  const deps: DockerAutostartDeps = {
    launch: async () => { calls.launch += 1; },
    probe: async () => { calls.probe += 1; return true; },
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    ...overrides,
  };
  const autostart = createDockerAutostart(deps);
  return { calls, start: autostart.start, claimRetry: autostart.claimRetry, advance: (ms: number) => { clock += ms; } };
}

// The engine answering after a few polls resolves the wait.
{
  let polls = 0;
  const { calls, start } = harness({ probe: async () => (polls += 1) >= 3 });
  await start('app');
  assert.equal(calls.launch, 1);
  assert.equal(polls, 3, 'The wait ends on the first ready probe.');
}

// Two apps, or a remounted card, join one launch.
{
  const { calls, start } = harness();
  const first = start('a');
  const second = start('b');
  const remount = start('a');
  assert.ok(first && second && remount);
  assert.equal(first, second, 'A second app joins the running wait.');
  assert.equal(first, remount, 'A remounted card joins the running wait.');
  await first;
  assert.equal(calls.launch, 1, 'Docker Desktop is launched once.');
}

// The card and its popup wait on one attempt, and only one of them may retry.
{
  const { start, claimRetry, advance } = harness();
  const first = start('app')!;
  const popup = start('app')!;
  await first;
  assert.equal(claimRetry('app', first), true, 'The first block waiting reruns the action.');
  assert.equal(claimRetry('app', popup), false, 'The other block must not rerun it: the second install answers 409.');
  advance(DOCKER_AUTOSTART_COOLDOWN_MS);
  const later = start('app')!;
  await later;
  assert.equal(claimRetry('app', later), true, 'A later attempt gets its own retry.');
}

// The retry reporting Docker stopped again goes manual, not round again.
{
  const { calls, start, advance } = harness();
  await start('app');
  assert.equal(start('app'), null, 'A repeat failure inside the cooldown must not launch again.');
  assert.equal(calls.launch, 1);
  advance(DOCKER_AUTOSTART_COOLDOWN_MS);
  const later = start('app');
  assert.ok(later, 'Docker stopping again later is a new automatic start.');
  await later;
  assert.equal(calls.launch, 2);
}

// The cooldown is per app: another app's first failure still starts Docker.
{
  const { start } = harness();
  await start('a');
  assert.ok(start('b'), 'One app having tried must not make another app manual.');
}

// A launch failure carries the host's words; the engine never answering times out.
{
  const { calls, start } = harness({ launch: async () => { throw new Error('Could not start Docker Desktop. Open it from Applications, then try again.'); } });
  await assert.rejects(start('app')!, /Open it from Applications/);
  assert.equal(calls.probe, 0, 'A failed launch does not wait for the engine.');
}
{
  const { start } = harness({ probe: async () => false });
  await assert.rejects(start('app')!, new RegExp(DOCKER_ENGINE_TIMEOUT_MESSAGE));
}

// A failed probe is "not ready yet", which httpDeps guarantees by not throwing.
const source = fs.readFileSync(path.join(process.cwd(), 'lib', 'appstore', 'docker-autostart.ts'), 'utf8');
assert.match(source, /\/api\/appstore\/postiz-docker\?probe=1'\)\.catch\(\(\) => null\)/, 'A dropped probe must not end the wait.');

// Only "stopped" starts Docker. Installing it stays the user's decision.
const block = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'AppStoreErrorBlock.tsx'), 'utf8');
assert.match(block, /if \(issue !== 'stopped'\) return;\s+const attempt = dockerAutostart\.start\(appId\);/, 'Automatic start must be limited to a stopped Docker.');

// A signed-out Codex CLI (OpenCreator) gets the existing Codex sign-in card, then the install is retried.
assert.match(block, /codexSignedOutIssue\(message\)\s*\n?\s*\/\/[^\n]*\n\s*\? <CodexCliLoginCard[^>]*onLoggedIn=\{onDockerReady\}/, 'Codex signed-out message must offer the sign-in card and retry.');
{
  const { codexSignedOutIssue } = await import('../components/appstore/AppStoreErrorBlock');
  assert.equal(codexSignedOutIssue("The app's install adapter failed: The Codex CLI is not signed in. Install the Codex CLI (npm install -g @openai/codex), run `codex login` in Terminal, then try again."), true);
  assert.equal(codexSignedOutIssue('Docker is installed but not running.'), false);
  assert.equal(codexSignedOutIssue(null), false);
}

// Detection honors Docker Desktop's own socket and the docker context, so a
// relocated HOME (CLI default /var/run/docker.sock missing) is not "not running".
{
  const files = new Map<string, string>();
  const hostDeps = (over: Partial<DockerHostDeps> & { sockets?: string[] } = {}): DockerHostDeps => ({
    env: {},
    platform: 'darwin',
    homes: ['/tmp/relocated', '/Users/real'],
    exists: (file) => (over.sockets ?? []).includes(file) || files.has(file),
    readFile: (file) => files.get(file) ?? null,
    ...over,
  });

  // Socket only at ~/.docker/run (the real account home) => found.
  assert.equal(
    resolveDockerHostFallback(hostDeps({ sockets: ['/Users/real/.docker/run/docker.sock'] })),
    'unix:///Users/real/.docker/run/docker.sock',
  );
  // The default socket works => leave the environment alone.
  assert.equal(resolveDockerHostFallback(hostDeps({ sockets: ['/var/run/docker.sock', '/Users/real/.docker/run/docker.sock'] })), null);
  // An explicit DOCKER_HOST wins and is never overridden.
  assert.equal(resolveDockerHostFallback(hostDeps({ env: { DOCKER_HOST: 'tcp://10.0.0.2:2375' }, sockets: ['/Users/real/.docker/run/docker.sock'] })), null);
  // Windows uses a named pipe; nothing to do.
  assert.equal(resolveDockerHostFallback(hostDeps({ platform: 'win32', sockets: ['/Users/real/.docker/run/docker.sock'] })), null);
  // Nothing anywhere => null, so the caller reports the honest "not running".
  assert.equal(resolveDockerHostFallback(hostDeps()), null);

  // The current docker context (colima) is honored before the Desktop paths.
  const context = createHash('sha256').update('colima').digest('hex');
  files.set('/Users/real/.docker/config.json', JSON.stringify({ currentContext: 'colima' }));
  files.set(`/Users/real/.docker/contexts/meta/${context}/meta.json`, JSON.stringify({ Endpoints: { docker: { Host: 'unix:///Users/real/.colima/default/docker.sock' } } }));
  assert.equal(
    resolveDockerHostFallback(hostDeps({ sockets: ['/Users/real/.colima/default/docker.sock', '/Users/real/.docker/run/docker.sock'] })),
    'unix:///Users/real/.colima/default/docker.sock',
  );
  files.clear();

  // apply() writes DOCKER_HOST only when a fallback is needed.
  const target = {} as NodeJS.ProcessEnv;
  assert.equal(applyDockerHostFallback(target, hostDeps({ env: target, sockets: ['/Users/real/.docker/run/docker.sock'] })), 'unix:///Users/real/.docker/run/docker.sock');
  assert.equal(target.DOCKER_HOST, 'unix:///Users/real/.docker/run/docker.sock');

  // A Finder-launched app has launchd's PATH: docker (in ~/.docker/bin or the app bundle) must still be found.
  const cliDeps = (exist: string[], platform = 'darwin', env: Record<string, string | undefined> = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }): DockerHostDeps => ({
    env, platform, homes: ['/tmp/relocated', '/Users/real'], exists: (f) => exist.includes(f), readFile: () => null,
  });
  {
    const env = { PATH: '/usr/bin:/bin' } as Record<string, string | undefined> as NodeJS.ProcessEnv;
    assert.equal(applyDockerCliPathFallback(env, cliDeps(['/Users/real/.docker/bin/docker'], 'darwin', env)), '/Users/real/.docker/bin');
    assert.equal(env.PATH, '/usr/bin:/bin:/Users/real/.docker/bin');
    const bundle = { PATH: '/usr/bin' } as Record<string, string | undefined> as NodeJS.ProcessEnv;
    assert.equal(applyDockerCliPathFallback(bundle, cliDeps(['/Applications/Docker.app/Contents/Resources/bin/docker'], 'darwin', bundle)), '/Applications/Docker.app/Contents/Resources/bin');
    const already = { PATH: '/usr/bin:/usr/local/bin' } as Record<string, string | undefined> as NodeJS.ProcessEnv;
    assert.equal(applyDockerCliPathFallback(already, cliDeps(['/usr/local/bin/docker', '/Users/real/.docker/bin/docker'], 'darwin', already)), null, 'docker already reachable: PATH untouched');
    assert.equal(already.PATH, '/usr/bin:/usr/local/bin');
    const none = { PATH: '/usr/bin' } as Record<string, string | undefined> as NodeJS.ProcessEnv;
    assert.equal(applyDockerCliPathFallback(none, cliDeps([], 'darwin', none)), null);
    const win = { PATH: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' } as Record<string, string | undefined> as NodeJS.ProcessEnv;
    assert.equal(applyDockerCliPathFallback(win, cliDeps(['C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe'], 'win32', win)), 'C:\\Program Files\\Docker\\Docker\\resources\\bin');
  }
}

console.log('verify-appstore-docker-autostart: ok');
