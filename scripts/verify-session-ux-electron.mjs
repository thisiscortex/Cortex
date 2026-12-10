import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-ux-state-'));
const providerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-ux-provider-'));
const electronRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-ux-electron-'));
const userData = path.join(electronRoot, 'userData');
const sessionData = path.join(electronRoot, 'sessionData');
const providerHome = path.join(fs.realpathSync(providerRoot), 'codex', 'sessions');
const rolloutDir = path.join(providerHome, '2026', '09');
const node22 = process.env.CORTEX_NODE22_BIN
  || execFileSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();
assert.equal(execFileSync(node22, ['-p', 'process.versions.node.split(".")[0]'], { encoding: 'utf8' }).trim(), '22',
  'Session UX verification requires Node 22; set CORTEX_NODE22_BIN when it is not first on PATH.');
const serverPath = path.join(root, '.next', 'standalone', 'server.js');

fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
fs.mkdirSync(sessionData, { recursive: true, mode: 0o700 });
fs.mkdirSync(rolloutDir, { recursive: true, mode: 0o700 });
assert.equal(fs.existsSync(serverPath), true, 'Build standalone before the full-app UX smoke.');

const sessionId = (index) => `10000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
const message = (role, text, phase) => ({
  type: 'response_item',
  payload: {
    type: 'message',
    role,
    ...(phase ? { phase } : {}),
    content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
  },
});

function writeRollout(index, fileName = `rollout-2026-09-17-${sessionId(index)}.jsonl`, duplicate = false) {
  const id = sessionId(index);
  // One real multi-session project qualifies sidebar 5 → 10 → 12 paging; the
  // remaining rows retain the broad many-project mount/idle workload.
  const cwd = index < 12 ? '/fixture/ux/paged-project' : `/fixture/ux/project-${index}`;
  const rows = [{ type: 'session_meta', payload: { cwd, id, model: 'fixture-model' } }];
  if (index === 0 && !duplicate) {
    for (let row = 0; row < 260; row += 1) {
      rows.push(message(
        row % 2 === 0 ? 'user' : 'assistant',
        row === 0 ? 'UX session 0' : row === 1 ? 'early marker 1' : row === 259 ? 'late marker 259' : `history row ${row}`,
        row % 2 === 0 ? undefined : 'final_answer',
      ));
    }
    rows.push(
      { type: 'event_msg', payload: { type: 'task_started', turn_id: 'ux-turn' } },
      { type: 'response_item', payload: { type: 'reasoning', turn_id: 'ux-turn', summary: [{ text: 'Disclosure state must survive polling' }] } },
      message('assistant', 'Checking stable row identity', 'commentary'),
      { type: 'response_item', payload: { id: 'ux-tool', role: 'assistant', type: 'custom_tool_call', name: 'inspect_fixture', input: { path: '/fixture/ux' }, turn_id: 'ux-turn' } },
      message('assistant', 'UX stable final answer', 'final_answer'),
      { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'ux-turn' } },
    );
  } else {
    rows.push(message('user', `UX session ${index}`), message('assistant', `Second-session marker ${index}`, 'final_answer'));
  }
  const target = path.join(rolloutDir, fileName);
  fs.writeFileSync(target, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, { mode: 0o600 });
  const timestamp = new Date(2_000_000_000_000 - index * 1_000 - (duplicate ? 500 : 0));
  fs.utimesSync(target, timestamp, timestamp);
  return target;
}

let primaryTranscript = '';
for (let index = 0; index < 170; index += 1) {
  const target = writeRollout(index);
  if (index === 0) primaryTranscript = target;
}
for (let index = 23; index < 170; index += 1) {
  writeRollout(index, `rollout-duplicate-${index}-${sessionId(index)}.jsonl`, true);
}
fs.writeFileSync(path.join(stateRoot, 'settings.json'), `${JSON.stringify({
  defaultProvider: 'codex',
  knowledgeGraphInitialBuildDone: true,
})}\n`, { mode: 0o600 });

const port = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    const selected = typeof address === 'object' && address ? address.port : 0;
    server.close((error) => error ? reject(error) : resolve(selected));
  });
});

const resultPath = path.join(electronRoot, 'result.json');
const mainPath = path.join(root, 'scripts', 'session-ux-electron-main.cjs');
execFileSync(node22, ['--check', mainPath], { stdio: 'pipe' });

let server;
let electron;
try {
  server = Bun.spawn([node22, serverPath], {
    cwd: root,
    env: {
      ...process.env,
      CORTEX_PROJECT_DIR: stateRoot,
      CORTEX_SESSION_CATALOG_TEST_MODE: '1',
      CORTEX_SESSION_CATALOG_TEST_ROOT: providerRoot,
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const serverDeadline = Date.now() + 20000;
  let ready = false;
  while (Date.now() < serverDeadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`, { cache: 'no-store' });
      if (response.ok) { ready = true; break; }
    } catch { /* startup */ }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(ready, true, 'Standalone server did not become ready.');

  if (process.env.CORTEX_UX_DEBUG_PREFLIGHT === '1') {
    const catalogResponse = await fetch(`http://127.0.0.1:${port}/api/session-catalog?provider=codex&limit=100`, { cache: 'no-store' });
    const catalog = await catalogResponse.json();
    const row = catalog.rows?.find((entry) => entry.sessionId === sessionId(0));
    assert(row, `Debug preflight catalog omitted the primary row: ${JSON.stringify(catalog).slice(0, 2000)}`);
    const pageResponse = await fetch(`http://127.0.0.1:${port}/api/session/${encodeURIComponent(row.slug)}/${encodeURIComponent(row.sessionId)}/page?provider=codex&limit=200&direction=backward`, { cache: 'no-store' });
    const page = await pageResponse.json();
    assert.equal(pageResponse.ok, true, `Debug preflight page failed (${pageResponse.status}): ${JSON.stringify(page).slice(0, 4000)}`);
  }

  electron = Bun.spawn([electronPath, mainPath], {
    cwd: root,
    env: {
      ...process.env,
      CORTEX_EXPECTED_REAL_HOME: os.homedir(),
      CORTEX_UX_USER_DATA: userData,
      CORTEX_UX_SESSION_DATA: sessionData,
      CORTEX_UX_TRANSCRIPT: primaryTranscript,
      CORTEX_UX_RESULT: resultPath,
      CORTEX_UX_ORIGIN: `http://127.0.0.1:${port}`,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const exitCode = await Promise.race([
    electron.exited,
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 65000)),
  ]);
  if (exitCode === 'timeout') {
    electron.kill();
    throw new Error('Full-app session UX smoke timed out.');
  }
  const stdout = await new Response(electron.stdout).text();
  const stderr = await new Response(electron.stderr).text();
  assert.equal(exitCode, 0, `${stdout}\n${stderr}`);
  assert.equal(fs.existsSync(resultPath), true, 'Full-app session UX smoke returned no result.');
  const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  assert.equal(result.error, undefined, result.error);
  assert.equal(result.cold.chat.rowStable, true);
  assert.equal(result.cold.chat.disclosureStable, true);
  assert.equal(result.cold.chat.composerDraftStable, true);
  assert.equal(result.cold.chat.historyFindHiddenByDefault, true);
  assert.equal(result.isolation.home, os.homedir());
  assert.deepEqual(result.isolation, { home: os.homedir(), userData, sessionData, partitions: result.isolation.partitions });
  console.log(JSON.stringify(result, null, 2));
} finally {
  electron?.kill();
  server?.kill();
  await Promise.race([
    Promise.allSettled([electron?.exited, server?.exited].filter(Boolean)),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
  fs.rmSync(stateRoot, { recursive: true, force: true });
  fs.rmSync(providerRoot, { recursive: true, force: true });
  fs.rmSync(electronRoot, { recursive: true, force: true });
}
