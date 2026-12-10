// Verifies that the cortex_builder MCP server speaks JSON-RPC over stdio and
// reaches Cortex through /api/builder with its bridge token — against a stub
// HTTP server, so this never touches a real Cortex install or GitHub.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'scripts', 'cortex-builder-mcp', 'server.mjs');
const TOKEN = 'a'.repeat(64);

interface SeenRequest {
  method: string;
  url: string;
  token: string | undefined;
  body: unknown;
}

const seen: SeenRequest[] = [];
let statusRequestCount = 0;
let ghLoginStarted = false;
let pollsAfterGhLogin = 0;
const stub = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    seen.push({
      method: req.method || '',
      url: req.url || '',
      token: req.headers['x-cortex-builder-token'] as string | undefined,
      body: raw ? JSON.parse(raw) : null,
    });
    if (req.url === '/api/builder/status') {
      statusRequestCount += 1;
      if (ghLoginStarted) pollsAfterGhLogin += 1;
    }
    if (req.url === '/api/builder/auth' && raw && JSON.parse(raw).action === 'gh-login-start') ghLoginStarted = true;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url === '/api/builder/branding' ? {
      branding: { supported: true, name: 'Acme Studio', logo: `data:image/png;base64,${'A'.repeat(50_000)}` },
      ...(req.method === 'POST' ? { changed: ['products/w3i/profile.json'] } : {}),
    } : req.url === '/api/builder/auth' ? {
      ghSession: { state: 'running' },
    } : req.url === '/api/builder/develop-run' && raw && JSON.parse(raw).action === 'stop' ? {
      stopped: true,
      run: { state: 'stopping', stage: 'stopping', stopReason: 'stop' },
    } : req.url === '/api/builder/develop-run' ? {
      run: {
        state: 'running',
        stage: 'ready',
        startedAt: 1_000,
        readyAt: 5_200,
        phase: 'Electron development app is running',
        command: 'bun run electron:dev',
        port: 3101,
        url: 'http://127.0.0.1:3101',
        tail: '',
      },
    } : req.url === '/api/builder/status' ? {
      github: { installed: true, version: '9.9.9', brewInstalled: true, loggedIn: false },
      auth: ghLoginStarted && pollsAfterGhLogin >= 3
        ? { connected: true, kind: 'gh-cli', user: { login: 'octocat' }, missingScopes: [], ghSession: null }
        : {
          connected: false,
          kind: null,
          user: null,
          missingScopes: [],
          ghSession: ghLoginStarted
            ? {
              id: 'session-1',
              kind: 'login',
              state: 'running',
              userCode: 'ABCD-1234',
              verificationUri: 'https://github.com/login/device',
              error: null,
              outputTail: '',
            }
            : null,
        },
    } : {
      job: {
        id: 'job-1',
        state: req.url === '/api/builder/job' ? 'completed' : 'running',
        tail: 'x'.repeat(20_000),
        commands: { pinned: 'curl pinned-install' },
      },
    }));
  });
});

await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', () => resolve()));
const port = (stub.address() as { port: number }).port;

const child = spawn(process.execPath, [serverPath], {
  env: {
    ...process.env,
    CORTEX_BUILDER_BRIDGE_URL: `http://127.0.0.1:${port}`,
    CORTEX_BUILDER_BRIDGE_TOKEN: TOKEN,
  },
  stdio: ['pipe', 'pipe', 'inherit'],
});

const lines = readline.createInterface({ input: child.stdout! });
const pending = new Map<number, (value: any) => void>();
lines.on('line', (line) => {
  const message = JSON.parse(line);
  pending.get(message.id)?.(message);
  pending.delete(message.id);
});

let nextId = 1;
function call(method: string, params?: unknown): Promise<any> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

try {
  const initialized = await call('initialize', { protocolVersion: '2025-03-26' });
  assert.equal(initialized.result.serverInfo.name, 'cortex-builder');

  const listed = await call('tools/list');
  const names: string[] = listed.result.tools.map((tool: { name: string }) => tool.name);
  for (const expected of [
    'get_status',
    'open_builder',
    'start_github_sign_in',
    'wait_for_github_sign_in',
    'install_github_cli',
    'grant_github_permissions',
    'list_repositories',
    'select_repository',
    'create_source_repository',
    'request_source_sync',
    'request_clean_source',
    'get_clean_source_confirmation',
    'confirm_clean_source',
    'cancel_clean_source',
    'run_electron_dev',
    'restart_electron_dev',
    'get_electron_dev_status',
    'stop_electron_dev',
    'get_release_candidate',
    'run_preflight',
    'request_publish',
    'request_retry',
    'get_confirmation',
    'confirm_publish',
    'cancel_publish',
    'get_job',
    'stop_job',
    'recheck_github_access',
    'disconnect_github',
    'repair_source',
    'get_signing_status',
    'set_signing_files',
    'clear_signing_files',
    'check_upstream_updates',
    'merge_upstream',
    'finish_upstream_merge',
    'abort_upstream_merge',
    'get_ci_status',
    'prepare_ci_workflows',
    'retry_cloud_build',
    'cancel_cloud_build',
    'get_actions_usage',
    'get_publish_channel',
    'get_submission',
    'get_builder_pass',
    'cancel_github_sign_in',
    'get_app_branding',
    'set_app_branding',
  ]) {
    assert.ok(names.includes(expected), `missing tool: ${expected}`);
  }
  // Cortex owns the browser now; the Builder MCP must not offer a second one.
  assert.ok(!names.some((name) => name.startsWith('browser_')));
  // A release request only parks a confirmation. The dedicated decision tool
  // is available only for a later explicit text/voice user confirmation.
  assert.ok(!names.includes('publish'));
  // Builder sets GitHub Actions up but never starts a build.
  assert.ok(!names.some((name) => /cloud_release|cloud_run/.test(name)));

  const status = await call('tools/call', { name: 'get_status', arguments: {} });
  assert.ok(!status.result.isError, JSON.stringify(status.result));
  assert.equal(seen.at(-1)?.url, '/api/builder/status');
  assert.equal(seen.at(-1)?.token, TOKEN, 'every bridge call must carry the token');

  const openBuilder = await call('tools/call', { name: 'open_builder', arguments: {} });
  assert.ok(!openBuilder.result.isError, JSON.stringify(openBuilder.result));
  assert.equal(seen.at(-1)?.method, 'POST');
  assert.equal(seen.at(-1)?.url, '/api/builder/overlay');
  assert.deepEqual(seen.at(-1)?.body, {});

  const startSignIn = await call('tools/call', { name: 'start_github_sign_in', arguments: {} });
  assert.ok(!startSignIn.result.isError, JSON.stringify(startSignIn.result));
  const authCalls = seen.filter((entry) => entry.url === '/api/builder/auth');
  assert.deepEqual(authCalls.at(-1)?.body, { action: 'gh-login-start' });
  assert.equal(seen.at(-1)?.url, '/api/builder/overlay');
  assert.deepEqual(seen.at(-1)?.body, {
    externalUrl: 'https://github.com/login/device',
    openOverlay: false,
  });

  const waitForSignIn = await call('tools/call', { name: 'wait_for_github_sign_in', arguments: {} });
  assert.ok(!waitForSignIn.result.isError, JSON.stringify(waitForSignIn.result));
  assert.equal(seen.at(-1)?.url, '/api/builder/status');
  const connectedPayload = JSON.parse(waitForSignIn.result.content[0].text);
  assert.equal(connectedPayload.auth.connected, true);
  assert.equal(connectedPayload.timedOut, false);
  assert.ok(pollsAfterGhLogin >= 3, 'the auth wait must poll through pending before connected');

  const installGh = await call('tools/call', { name: 'install_github_cli', arguments: {} });
  assert.ok(!installGh.result.isError, JSON.stringify(installGh.result));
  assert.deepEqual(seen.filter((entry) => entry.url === '/api/builder/auth').at(-1)?.body, { action: 'gh-install' });

  const createSource = await call('tools/call', { name: 'create_source_repository', arguments: {} });
  assert.ok(!createSource.result.isError, JSON.stringify(createSource.result));
  assert.equal(seen.at(-1)?.url, '/api/builder/repositories');
  assert.deepEqual(seen.at(-1)?.body, { action: 'create-source' });

  await call('tools/call', { name: 'request_clean_source', arguments: {} });
  assert.equal(seen.at(-1)?.url, '/api/builder/source-clean');
  assert.deepEqual(seen.at(-1)?.body, { action: 'request' });

  await call('tools/call', { name: 'get_clean_source_confirmation', arguments: {} });
  assert.equal(seen.at(-1)?.method, 'GET');
  assert.equal(seen.at(-1)?.url, '/api/builder/source-clean');

  await call('tools/call', { name: 'confirm_clean_source', arguments: { confirmationId: 'clean-1' } });
  assert.deepEqual(seen.at(-1)?.body, { action: 'confirm', id: 'clean-1' });

  await call('tools/call', { name: 'cancel_clean_source', arguments: { confirmationId: 'clean-2' } });
  assert.deepEqual(seen.at(-1)?.body, { action: 'deny', id: 'clean-2' });

  const runElectron = await call('tools/call', { name: 'run_electron_dev', arguments: {} });
  assert.ok(!runElectron.result.isError, JSON.stringify(runElectron.result));
  assert.equal(seen.at(-2)?.url, '/api/builder/develop-run');
  assert.deepEqual(seen.at(-2)?.body, { action: 'start' });
  assert.equal(seen.at(-1)?.method, 'GET');
  assert.equal(seen.at(-1)?.url, '/api/builder/develop-run');

  const restartElectron = await call('tools/call', { name: 'restart_electron_dev', arguments: {} });
  assert.ok(!restartElectron.result.isError, JSON.stringify(restartElectron.result));
  assert.deepEqual(seen.at(-2)?.body, { action: 'restart' });
  assert.equal(seen.at(-1)?.method, 'GET', 'restart waits for authoritative readback');
  assert.match(restartElectron.result.content[0].text, /"readyInMs":4200/, 'a ready run reports how long the restart took');

  await call('tools/call', { name: 'get_electron_dev_status', arguments: {} });
  assert.equal(seen.at(-1)?.method, 'GET');
  assert.equal(seen.at(-1)?.url, '/api/builder/develop-run');

  await call('tools/call', { name: 'stop_electron_dev', arguments: {} });
  assert.equal(seen.at(-2)?.method, 'POST');
  assert.equal(seen.at(-2)?.url, '/api/builder/develop-run');
  assert.deepEqual(seen.at(-2)?.body, { action: 'stop' });
  assert.equal(seen.at(-1)?.method, 'GET', 'a stop waits for authoritative readback instead of returning "stopping"');

  await call('tools/call', { name: 'request_retry', arguments: { signed: true } });
  assert.equal(seen.at(-1)?.url, '/api/builder/release');
  assert.deepEqual(seen.at(-1)?.body, { action: 'retry', signed: true });

  await call('tools/call', { name: 'confirm_publish', arguments: { confirmationId: 'confirm-1' } });
  assert.equal(seen.at(-2)?.url, '/api/builder/confirmation');
  assert.deepEqual(seen.at(-2)?.body, { id: 'confirm-1', decision: 'confirm' });
  assert.equal(seen.at(-1)?.url, '/api/builder/job');

  await call('tools/call', { name: 'cancel_publish', arguments: { confirmationId: 'confirm-1' } });
  assert.equal(seen.at(-1)?.url, '/api/builder/confirmation');
  assert.deepEqual(seen.at(-1)?.body, { id: 'confirm-1', decision: 'deny' });

  // A long job log is trimmed before it reaches the model's context.
  const job = await call('tools/call', { name: 'get_job', arguments: {} });
  const payload = JSON.parse(job.result.content[0].text);
  assert.ok(payload.job.tail.length < 20_000);
  assert.match(payload.job.tail, /earlier log characters omitted/);

  // Unknown arguments are rejected rather than forwarded.
  const rejected = await call('tools/call', { name: 'get_job', arguments: { surprise: true } });
  assert.equal(rejected.result.isError, true);
  assert.match(rejected.result.content[0].text, /Unexpected argument/);

  // App name & logo: the agent sends a path, never image bytes, and the logo
  // preview is reduced to hasLogo before it reaches the model's context.
  const branding = await call('tools/call', { name: 'get_app_branding', arguments: {} });
  assert.equal(seen.at(-1)?.method, 'GET');
  assert.equal(seen.at(-1)?.url, '/api/builder/branding');
  const brandingPayload = JSON.parse(branding.result.content[0].text);
  assert.deepEqual(brandingPayload.branding, { supported: true, name: 'Acme Studio', hasLogo: true });
  const setBranding = await call('tools/call', { name: 'set_app_branding', arguments: { name: 'Acme Studio', logoPath: '/Users/me/acme.png' } });
  assert.ok(!setBranding.result.isError, JSON.stringify(setBranding.result));
  assert.equal(seen.at(-1)?.method, 'POST');
  assert.deepEqual(seen.at(-1)?.body, { name: 'Acme Studio', logoPath: '/Users/me/acme.png' });
  assert.doesNotMatch(setBranding.result.content[0].text, /base64/);
  const seenBeforeEmpty = seen.length;
  const emptyBranding = await call('tools/call', { name: 'set_app_branding', arguments: {} });
  assert.equal(emptyBranding.result.isError, true);
  assert.equal(seen.length, seenBeforeEmpty, 'an empty branding change never reaches Cortex');
  const bytesRejected = await call('tools/call', { name: 'set_app_branding', arguments: { logo: 'data:image/png;base64,AAAA' } });
  assert.match(bytesRejected.result.content[0].text, /Unexpected argument: logo/);

  // ── Engine registration ──────────────────────────────────────
  const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
  assert.match(read('lib/engines/claude.ts'), /cortexBuilder \? cortexBuilderMcpSpawnSpec\(\) : null/);
  assert.match(read('lib/engines/claude.ts'), /cortex_builder:/);
  const sharedHarness = read('lib/codex-harness-capabilities.ts');
  assert.match(sharedHarness, /cortexBuilder: input\.cortexBuilder \? cortexBuilderMcpSpawnSpec\(\) : null/);
  assert.match(read('lib/engines/codex.ts'), /codexHarnessCapabilities\(\{\s*provider: 'codex'/s);
  assert.match(read('lib/engines/meta.ts'), /codexHarnessCapabilities\(\{\s*provider: 'meta'/s);
  assert.match(read('lib/engines/local.ts'), /cortexBuilder: cortexBuilder \? cortexBuilderMcpSpawnSpec\(\) : null/);
  assert.match(read('lib/antigravity-cli-runner.ts'), /input\.cortexBuilder \? cortexBuilderMcpSpawnSpec\(\) : null/);
  assert.match(read('lib/grok-cli-runner.ts'), /input\.cortexBuilder \? cortexBuilderMcpSpawnSpec\(\) : null/);
  assert.match(read('lib/kimi-cli-runner.ts'), /input\.cortexBuilder \? cortexBuilderMcpSpawnSpec\(\) : null/);
  assert.match(read('lib/engines/codex-app-server.ts'), /codexCortexBuilderMcpArgs/);

  // The prompt is now templated per Builder target (lib/cortex-builder-mcp.ts:
  // cortexBuilderSystemPrompt), so its content is checked against the rendered
  // runtime string for the Cortex target — the one CORTEX_BUILDER_SYSTEM_PROMPT
  // is bound to — rather than the source file's literal text.
  const { CORTEX_BUILDER_SYSTEM_PROMPT: prompt } = await import('../lib/cortex-builder-mcp');
  const serverSource = read('scripts/cortex-builder-mcp/server.mjs');
  assert.match(prompt, /Never claim a release was published from a pending confirmation/);
  assert.match(prompt, /call open_builder/);
  assert.match(prompt, /Never use Computer, shell commands, macOS `open`/);
  assert.match(prompt, /If open_builder is absent from this session’s tool list/);
  assert.match(prompt, /call start_github_sign_in/);
  assert.match(prompt, /ask only that the user enter it and authorize/);
  assert.match(prompt, /do not tell them to visit the URL, click another Open button, or open Builder/);
  assert.match(prompt, /leaves the Builder popup closed/);
  assert.match(prompt, /call wait_for_github_sign_in and keep the turn open/);
  assert.match(prompt, /never finish the turn or ask the user to say when they are done/);
  assert.match(serverSource, /async function waitForGithubSignIn\(\)/);
  assert.match(prompt, /Builder signs in through the GitHub CLI \(gh\) on this Mac, never through a GitHub App/);
  assert.match(prompt, /call grant_github_permissions/);
  assert.match(prompt, /Never run gh auth login, gh auth refresh, gh auth logout or brew yourself/);
  assert.match(prompt, /call create_source_repository/);
  assert.match(prompt, /Never call confirm_publish or cancel_publish in the same user turn that first creates the confirmation/);
  assert.match(prompt, /do not ask the user to confirm the unchanged target twice/);
  assert.match(prompt, /waits for terminal readback so you can return the pinned install curl/);
  assert.match(serverSource, /async function waitForTerminalJob\(\)/);
  assert.match(serverSource, /const terminal = await waitForTerminalJob\(\)/);
  assert.match(prompt, /Text and live voice carry equal user authority/);
  assert.match(prompt, /call get_app_branding, then set_app_branding/);
  assert.match(prompt, /never edit products\/\*\/profile\.json/);
  assert.match(prompt, /Never run `git push`/, 'the push policy is the point of this prompt');
  assert.match(prompt, /request_clean_source followed by a later explicit confirmation/);
  assert.match(prompt, /thisiscortex\/Cortex-AI main/);
  assert.match(prompt, /same development appId\/productName as initial installation; a private source keeps its own history and gets the official source as one new Cortex Builder commit on top/);
  assert.match(prompt, /Never substitute shell git reset\/clean\/pull commands/);
  assert.match(prompt, /call run_electron_dev/);
  assert.match(prompt, /fixed Develop checkout with `bun run electron:dev` on a free localhost port from 31000/);
  assert.match(prompt, /never ask the user to stop another Cortex instance to free a port/);
  assert.match(prompt, /3\. Reload: call restart_electron_dev/, 'the dev loop names its reload step');
  assert.match(prompt, /do not restart for them/, 'hot-reloaded code needs no restart');
  assert.match(prompt, /After three failed restarts in a row/);
  assert.match(prompt, /then call stop_electron_dev/);
  assert.match(prompt, /Never substitute shell, terminal, Computer, or macOS `open`/);
  assert.match(serverSource, /name: 'confirm_clean_source'/);
  assert.match(serverSource, /name: 'run_electron_dev'/);
  assert.match(serverSource, /name: 'restart_electron_dev'/);
  assert.match(serverSource, /waitForElectronDevelopRun/);
  assert.doesNotMatch(prompt, /Builder's native browser/, 'Builder no longer has its own browser');
  // Both turn routes must actually append the policy for whichever target the
  // session's cwd resolves to (not a hardcoded Cortex-only prompt), and must
  // do so as a real splice, not merely import the resolver.
  for (const route of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts']) {
    const source = read(route);
    assert.match(source, /import \{ builderSystemPromptForCwd, cortexBuilderEnabledForCwd \} from '@\/lib\/cortex-builder-mcp'/);
    assert.match(source, /cortexBuilder \? builderSystemPromptForCwd\((?:cwd|sessionCwd)\) : ''/);
  }
  const mcpSource = read('lib/cortex-builder-mcp.ts');
  assert.match(mcpSource, /targetForWorkspace\(cwd\) !== null/,
    'auto-attach must resolve any registered target\'s workspace, not only Cortex\'s');
  // The Develop workspace auto-enables Builder while unrelated projects retain
  // their per-conversation opt-in on follow-up turns.
  assert.match(
    read('app/api/session/[slug]/[sessionId]/route.ts'),
    /cortexBuilderEnabledForCwd\(\s*sessionCwd,\s*body\.cortexBuilder === true \|\| sessionSettings\.cortexBuilder/s,
  );
  assert.match(read('app/api/session/new/route.ts'), /cortexBuilderEnabledForCwd\(cwd, cortexBuilder\)/);

  // ── Target registry surface: list_targets / set_active_target ──
  assert.match(serverSource, /name: 'list_targets'/);
  assert.match(serverSource, /name: 'set_active_target'/);
  assert.match(serverSource, /bridge\('GET', '\/api\/builder\/targets'\)/);
  assert.match(serverSource, /bridge\('POST', '\/api\/builder\/targets'/);
  assert.match(read('app/api/builder/targets/route.ts'), /withBuilder/);
  assert.match(serverSource, /required: \['expectedTarget', 'expectedRepo', 'expectedTag', 'expectedCommit'\]/,
    'a publish request must pin the Builder target as well as repo, tag, and commit');

  // A session with no resolved target gets the neutral variant, not a prompt
  // that silently assumes Cortex.
  const { cortexBuilderSystemPrompt } = await import('../lib/cortex-builder-mcp');
  const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');
  const neutralPrompt = cortexBuilderSystemPrompt(null);
  assert.match(neutralPrompt, /Call list_targets/);
  assert.doesNotMatch(neutralPrompt, /thisiscortex\/Cortex-AI/, 'the neutral prompt must not assume a target');
  assert.equal(cortexBuilderSystemPrompt(CORTEX_BUILDER_TARGET), prompt, 'the static export must match the templated Cortex prompt');
} finally {
  child.kill();
  stub.close();
}

console.log('Cortex Builder MCP integration verification passed.');
