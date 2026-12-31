import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dopamineTradeMcpSpawnSpec } from './dopamine-trade-mcp';

function dirs(policy?: string, withServer = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-trade-'));
  const current = path.join(root, 'current');
  fs.mkdirSync(path.join(current, 'mcp'), { recursive: true });
  if (withServer) fs.writeFileSync(path.join(current, 'mcp', 'trade-server.mjs'), '');
  if (policy) fs.writeFileSync(path.join(root, 'agent-trading.json'), policy);
  return { current, data: root, envFile: path.join(root, 'execution.env') };
}

test('is not offered until the user turns trading on', () => {
  assert.equal(dopamineTradeMcpSpawnSpec(dirs()), null);
  assert.equal(dopamineTradeMcpSpawnSpec(dirs('{"mode":"off"}')), null);
  assert.equal(dopamineTradeMcpSpawnSpec(dirs('not json')), null);
});

test('is offered for testnet and live when the server is installed', () => {
  for (const mode of ['testnet', 'live']) {
    const input = dirs(JSON.stringify({ mode }));
    assert.equal(dopamineTradeMcpSpawnSpec(input)?.env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE, input.envFile);
  }
  assert.equal(dopamineTradeMcpSpawnSpec(dirs('{"mode":"live"}', false)), null);
});
