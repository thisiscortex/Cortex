import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDopamineMobileLink, LinkError, type StrategySignalInput } from '../lib/dopamine-mobile-link';
import { writePairing } from '../lib/dopamine-mobile-link/store';
import {
  DOPAMINE_LINK_LIVE_ACK,
  DOPAMINE_LINK_TOOLS,
  DopamineLinkMcpError,
  isDopamineLinkTool,
  runDopamineLinkTool,
  type DopamineLinkDeps,
} from '../lib/dopamine-mobile-link/mcp';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const API_KEY = 'test-api-key-should-never-leak-123456';
const PAIRED = {
  paired: true,
  accountLabel: 'vi***@example.com',
  pairedAt: '2026-10-08T00:00:00.000Z',
  webhookHost: 'api.dopamineapp.com',
  lastTest: { at: '2026-10-08T00:01:00.000Z', ok: true, status: '204' },
};
const UNPAIRED = { paired: false, accountLabel: null, pairedAt: null, webhookHost: null, lastTest: null };
const LIVE = { acknowledgement: DOPAMINE_LINK_LIVE_ACK, coinpair: 'BTCUSD', resolution: '1h', signalType: 'buy', strategyId: 'btc-trend' };

function fakeDeps(status = PAIRED, overrides: Partial<DopamineLinkDeps> = {}) {
  const calls = { test: 0, sent: [] as StrategySignalInput[] };
  const deps: DopamineLinkDeps = {
    getLinkStatus: () => status,
    sendTest: async () => { calls.test += 1; return { status: 204 }; },
    sendSignal: async (input) => { calls.sent.push(input); return { status: 204 }; },
    ...overrides,
  };
  return { deps, calls };
}

async function expectMcpError(run: () => Promise<unknown>, code: string, label: string) {
  try {
    await run();
  } catch (error) {
    assert(error instanceof DopamineLinkMcpError && error.code === code, `${label}: expected ${code}, got ${String(error)}`);
    return;
  }
  throw new Error(`${label}: expected ${code}`);
}

// Tool names agree across the lib handler, the MCP definitions and the route allow-list.
const toolsModule = await import('../scripts/cortex-mcp/dopamine-link-tools.mjs');
const mcpNames = toolsModule.DOPAMINE_LINK_TOOLS.map((tool: { name: string }) => tool.name).sort();
assert(JSON.stringify(mcpNames) === JSON.stringify([...DOPAMINE_LINK_TOOLS].sort()), 'MCP tool names must match the handler tool names');
assert(toolsModule.DOPAMINE_LINK_LIVE_ACK === DOPAMINE_LINK_LIVE_ACK, 'live acknowledgement must match between MCP and handler');
assert(isDopamineLinkTool('dopamine_link_status') && !isDopamineLinkTool('pair') && !isDopamineLinkTool(undefined), 'only the three tools are routable');
const liveTool = toolsModule.DOPAMINE_LINK_TOOLS.find((tool: { name: string }) => tool.name === 'dopamine_link_send_live_signal');
assert(liveTool?.inputSchema.required.includes('acknowledgement'), 'the live tool must require an acknowledgement');

// status never sends anything.
{
  const { deps, calls } = fakeDeps();
  const result = await runDopamineLinkTool('dopamine_link_status', {}, deps);
  assert((result.status as typeof PAIRED).paired === true, 'status relays pairing state');
  assert(calls.test === 0 && calls.sent.length === 0, 'status must not post anything');
}

// check_push: not paired -> no network, paired -> exactly one test signal.
{
  const { deps, calls } = fakeDeps(UNPAIRED as never);
  const result = await runDopamineLinkTool('dopamine_link_check_push', {}, deps);
  assert(result.verdict === 'not-paired' && calls.test === 0, 'unpaired check_push must not post');
}
{
  const { deps, calls } = fakeDeps();
  const result = await runDopamineLinkTool('dopamine_link_check_push', {}, deps);
  assert(result.verdict === 'accepted' && calls.test === 1 && calls.sent.length === 0, 'paired check_push posts one test signal and no live signal');
}
{
  const { deps } = fakeDeps(PAIRED, { sendTest: async () => { throw new LinkError('UNAUTHORIZED', 'QR is invalid.'); } });
  const result = await runDopamineLinkTool('dopamine_link_check_push', {}, deps);
  assert(result.verdict === 'rejected' && result.code === 'UNAUTHORIZED', 'link errors become a rejected verdict');
}
{
  const { deps } = fakeDeps(PAIRED, { sendTest: async () => { throw new Error('boom with details'); } });
  let thrown = false;
  try { await runDopamineLinkTool('dopamine_link_check_push', {}, deps); } catch { thrown = true; }
  assert(thrown, 'unexpected errors must propagate so the route can hide their text');
}

// Live signal: acknowledgement and validation come before any network call.
{
  const { deps, calls } = fakeDeps();
  const { acknowledgement: _ack, ...withoutAck } = LIVE;
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', withoutAck, deps), 'acknowledgement_required', 'missing acknowledgement');
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, acknowledgement: 'yes' }, deps), 'acknowledgement_required', 'wrong acknowledgement');
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, coinpair: 'btc' }, deps), 'invalid_arguments', 'bad coinpair');
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, resolution: '2h' }, deps), 'invalid_arguments', 'bad resolution');
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, signalType: 'long' }, deps), 'invalid_arguments', 'bad signalType');
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, strategyId: 'has space' }, deps), 'invalid_arguments', 'bad strategyId');
  await expectMcpError(() => runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, apiKey: 'x' }, deps), 'invalid_arguments', 'unsupported field');
  assert(calls.sent.length === 0 && calls.test === 0, 'a rejected live signal must never reach the webhook');
}
{
  const { deps, calls } = fakeDeps();
  const result = await runDopamineLinkTool('dopamine_link_send_live_signal', { ...LIVE, strategyName: 'BTC trend' }, deps);
  assert(result.sent === true && calls.sent.length === 1, 'an acknowledged live signal is sent once');
  assert(calls.sent[0].coinpair === 'BTCUSD' && calls.sent[0].strategyName === 'BTC trend' && !('acknowledgement' in calls.sent[0]), 'only the signal fields are forwarded');
}
{
  const { deps } = fakeDeps(PAIRED, { sendSignal: async () => { throw new LinkError('NOT_PAIRED', 'Pair first.'); } });
  const result = await runDopamineLinkTool('dopamine_link_send_live_signal', LIVE, deps);
  assert(result.sent === false && result.code === 'NOT_PAIRED', 'link errors on a live signal are reported, not thrown');
}

// Real link module against a temp pairing file and a fake fetch: the saved key is used for the
// request but never appears in any tool result.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-link-mcp-'));
  const filePath = path.join(dir, 'pairing.json');
  try {
    writePairing({
      schemaVersion: 1,
      apiKey: API_KEY,
      webhookUrl: 'https://api.dopamineapp.com/v1/signal-community',
      nonce: '00112233445566778899aabbccddeeff',
      accountLabel: 'vi***@example.com',
      pairedAt: '2026-10-08T00:00:00.000Z',
      lastTest: null,
    }, filePath);
    const requests: Array<{ url: string; body: string }> = [];
    const link = createDopamineMobileLink({
      filePath,
      fetch: (async (url: string, init: { body: string }) => {
        requests.push({ url, body: init.body });
        return new Response(null, { status: 204 });
      }) as never,
    });
    const deps: DopamineLinkDeps = { getLinkStatus: link.getLinkStatus, sendTest: link.sendTest, sendSignal: link.sendSignal };
    const outputs = [
      await runDopamineLinkTool('dopamine_link_status', {}, deps),
      await runDopamineLinkTool('dopamine_link_check_push', {}, deps),
      await runDopamineLinkTool('dopamine_link_send_live_signal', LIVE, deps),
    ];
    assert(requests.length === 2, 'check_push and the live signal each post exactly once');
    assert(requests.every((request) => request.url === 'https://api.dopamineapp.com/v1/signal-community'), 'posts go to the saved webhook URL');
    assert(requests.every((request) => request.body.includes(API_KEY)), 'the saved key is used for the webhook request');
    assert(!JSON.stringify(outputs).includes(API_KEY), 'no tool result may contain the saved API key');
    assert(JSON.parse(requests[1].body).raw.w3i.kind === 'live' && JSON.parse(requests[0].body).raw.w3i.kind === 'test', 'check_push sends a test signal, the live tool a live one');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The route authenticates before parsing and is W3I-only; the MCP server exposes the tools only
// when the spawn spec enables them.
const route = fs.readFileSync('app/api/dopamine-mobile-link/mcp/route.ts', 'utf8');
assert(route.indexOf("ACTIVE_PRODUCT_ID !== 'w3i'") < route.indexOf('boundedBody(request)'), 'the W3I gate must precede body parsing');
assert(route.indexOf('activeTurnSnapshot(turnId)') < route.indexOf('boundedBody(request)'), 'authorization must precede body parsing');
const server = fs.readFileSync('scripts/cortex-mcp/server.mjs', 'utf8');
assert(server.includes("process.env.CORTEX_DOPAMINE_LINK_ENABLED === '1' ? DOPAMINE_LINK_TOOLS"), 'MCP tools are gated by the spawn-spec flag');
const spawnSpec = fs.readFileSync('lib/cortex-mcp.ts', 'utf8');
assert(spawnSpec.includes("ACTIVE_PRODUCT_ID === 'w3i' ? { CORTEX_DOPAMINE_LINK_ENABLED: '1' }"), 'only the W3I product enables the tools');

console.log('Dopamine Mobile link MCP ok');
