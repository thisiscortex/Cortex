'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

for (const provider of ['plugins', 'plugins-claude']) {
  test(`${provider}: repeated MCP startup and health checks never launch TradingView`, (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine launcher '));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const server = path.join(root, 'tradingview-mcp', 'src', 'server.js');
    const recovery = path.join(root, 'scripts', 'tradingview-ensure.js');
    const trace = path.join(root, 'spawns.jsonl');
    const preload = path.join(root, 'trace.cjs');
    fs.mkdirSync(path.dirname(server), { recursive: true });
    fs.mkdirSync(path.dirname(recovery), { recursive: true });
    // Observe real launcher child creation, including detached children that
    // could otherwise finish after the launcher exits and escape the assertion.
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const cp = require('node:child_process');
      const original = cp.spawn;
      cp.spawn = function(command, args, options) {
        fs.appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ args, detached: !!options?.detached }) + '\\n');
        return original.apply(this, arguments);
      };
      require('node:module').syncBuiltinESMExports();
    `);
    fs.writeFileSync(recovery, 'process.exit(0);');
    fs.writeFileSync(server, `
      const lines = require('node:readline').createInterface({ input: process.stdin });
      lines.on('line', (line) => {
        const request = JSON.parse(line);
        const result = request.method === 'initialize'
          ? { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
          : request.method === 'tools/list'
            ? { tools: [{ name: 'tv_health_check' }, { name: 'tv_launch' }] }
            : { content: [{ type: 'text', text: JSON.stringify({
                connected: false,
                launched: request.params.name === 'tv_launch',
                secretPresent: !!process.env.DOPAMINE_TEST_PRIVATE_KEY,
              }) }] };
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n');
      });
      lines.on('close', () => { process.exitCode = Number(process.env.DOPAMINE_TEST_EXIT_CODE || 0); });
    `);
    const source = process.env.CORTEX_DOPAMINE_LAUNCHER_TEST_SOURCE || path.resolve(__dirname, '..');
    const launcher = path.join(source, provider, 'dopamine-hyperliquid', 'mcp', 'launcher.mjs');
    function run(tool, exitCode = 0) {
      const requests = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: tool, arguments: {} } },
      ];
      const result = spawnSync(process.execPath, ['--require', preload, launcher], {
        input: requests.map((request) => JSON.stringify(request)).join('\n') + '\n',
        encoding: 'utf8', timeout: 10_000,
        env: {
          ...process.env,
          DOPAMINE_HYPERLIQUID_ROOT: root,
          DOPAMINE_TEST_PRIVATE_KEY: 'fixture-secret',
          DOPAMINE_TEST_EXIT_CODE: String(exitCode),
        },
      });
      assert.ifError(result.error);
      assert.equal(result.status, exitCode, result.stderr);
      const responses = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
      assert.deepEqual(responses.map((response) => response.id), [1, 2, 3]);
      assert.equal(responses[1].result.tools.length, 2);
      const health = JSON.parse(responses[2].result.content[0].text);
      assert.equal(health.secretPresent, false);
      return health;
    }
    // Closed Desktop / unavailable CDP must stay closed across new agent turns.
    for (let turn = 0; turn < 3; turn += 1) {
      assert.equal(run('tv_health_check').launched, false);
    }
    assert.equal(run('tv_launch', 17).launched, true, 'explicit chart tools still reach the MCP server');
    const spawns = fs.readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(spawns, Array.from({ length: 4 }, () => ({ args: [server], detached: false })));
  });
}

test('Claude MCP explicitly forwards the active-product runtime root', () => {
  const source = process.env.CORTEX_DOPAMINE_LAUNCHER_TEST_SOURCE || path.resolve(__dirname, '..');
  const config = JSON.parse(fs.readFileSync(path.join(source, 'plugins-claude/dopamine-hyperliquid/.mcp.json'), 'utf8'));
  assert.equal(config.tradingview.env.DOPAMINE_HYPERLIQUID_ROOT, '${DOPAMINE_HYPERLIQUID_ROOT:-}');
});
