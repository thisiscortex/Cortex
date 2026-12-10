import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-computer-stop-'));
process.env.CORTEX_PROJECT_DIR = stateRoot;

try {
  // Import after setting the isolated state root because lib/paths resolves
  // COMPUTER_CONTROL_STOP_FILE at module evaluation time.
  const {
    clearComputerControlStopFile,
    computerControlSessionMcpSpec,
    computerControlSpawnSpec,
    computerControlStopFileForSession,
    writeComputerControlStopFile,
  } = await import('../lib/computer-control');
  const { requireCuaSessionKey } = await import('../lib/cua/mcp-authorization');
  const { COMPUTER_CONTROL_STOP_FILE } = await import('../lib/paths');

  const sessionA = 'provider/session-a';
  const sessionB = 'provider/session-b';
  const stopA = computerControlStopFileForSession(sessionA);
  const stopB = computerControlStopFileForSession(sessionB);

  assert.notEqual(stopA, stopB, 'each session must own a distinct stop sentinel');
  assert.equal(stopA.includes(sessionA), false, 'session ids must not become path components');
  assert.equal(stopA.startsWith(`${COMPUTER_CONTROL_STOP_FILE}.`), true);

  const specA = computerControlSpawnSpec(sessionA);
  const specB = computerControlSpawnSpec(sessionB);
  assert.ok(specA && specB, 'computer MCP spawn specs must be available');
  assert.equal(specA.env.CC_STOP_FILE, stopA);
  assert.equal(specB.env.CC_STOP_FILE, stopB);

  const museSessionId = '01a0e613-e308-7dd2-8d19-102259376799';
  const museSpec = computerControlSessionMcpSpec(museSessionId, {
    provider: 'meta', slug: 'meta-project', sessionId: museSessionId,
  });
  assert.ok(museSpec, 'Muse session MCP spawn spec must be available');
  assert.deepEqual(museSpec.env, { ELECTRON_RUN_AS_NODE: '1' }, 'provider config must not contain CUA capabilities');
  const handoff = JSON.parse(fs.readFileSync(museSpec.handoffPath, 'utf8'));
  assert.equal(handoff.worker, 'server');
  assert.equal(handoff.env.CC_PROVIDER, 'meta');
  assert.equal(handoff.env.CC_SESSION_ID, museSessionId);
  assert.deepEqual(requireCuaSessionKey(handoff.env.CC_SESSION_KEY), {
    provider: 'meta', slug: 'meta-project', sessionId: museSessionId,
  });
  fs.rmSync(path.dirname(museSpec.handoffPath), { recursive: true, force: true });

  writeComputerControlStopFile(sessionA, 'toggle off');
  assert.equal(fs.existsSync(stopA), true, 'stopping A must create A sentinel');
  assert.equal(fs.existsSync(stopB), false, 'stopping A must not create B sentinel');

  clearComputerControlStopFile(sessionB);
  assert.equal(fs.existsSync(stopA), true, 'enabling B must not clear A sentinel');

  clearComputerControlStopFile(sessionA);
  assert.equal(fs.existsSync(stopA), false, 'enabling A must clear A sentinel');

  console.log('computer-control session stop isolation verified');
} finally {
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
