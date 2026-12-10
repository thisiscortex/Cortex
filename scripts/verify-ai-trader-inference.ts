import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseClaudeStructuredOutput } from '@/lib/ai-trader-inference/adapters/claude';
import { parseCodexStructuredOutput, CODEX_AI_TRADER_CWD_ARGS, CODEX_AI_TRADER_DISABLED_FEATURES } from '@/lib/ai-trader-inference/adapters/codex';
import { parseGrokStructuredOutput } from '@/lib/ai-trader-inference/adapters/grok';
import { antigravityAiTraderAdapter } from '@/lib/ai-trader-inference/adapters/antigravity';
import { AiTraderInferenceError, classifyProviderFailure, sanitizeProviderMessage } from '@/lib/ai-trader-inference/errors';
import { validateLegacyInferenceRequest } from '@/lib/ai-trader-inference/legacy';
import { boundedProcessFailureMessage, isolatedProviderEnv, withPrivateTempDir, writePrivateFile } from '@/lib/ai-trader-inference/process';
import { AI_TRADER_SYSTEM_PROMPT, buildHyperliquidPrompt } from '@/lib/ai-trader-inference/prompt';
import { requiresAiTraderCapabilityFixture } from '@/lib/ai-trader-inference/readiness';
import {
  HYPERLIQUID_DECISION_SCHEMA,
  PROVIDER_TEST_SCHEMA,
  validateDecisionBatch,
  validateInferenceRequest,
  validateProviderTestOutput,
} from '@/lib/ai-trader-inference/schemas';
import { AI_TRADER_PROVIDER_KINDS } from '@/lib/ai-trader-inference/types';
import { requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';
import { normalizeAiTraderInferenceSettings } from '@/lib/settings';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureRoot = path.join(root, 'scripts', 'fixtures', 'ai-trader');
const require = createRequire(import.meta.url);
const { createAiTraderPlanRegistry } = require(path.join(root, 'electron', 'ai-trader-plan-registry.js'));
const { __testUtils: { attachTradingViewCaptures } } = require(path.join(root, 'electron', 'ai-trader-main.js'));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function fixture(name: string) {
  return readFile(path.join(fixtureRoot, name), 'utf8');
}

function expectThrow(run: () => unknown, includes?: string) {
  try { run(); } catch (error) {
    if (includes) assert(String((error as Error).message).includes(includes), `Expected error containing ${includes}.`);
    return error;
  }
  throw new Error('Expected operation to throw.');
}

assert(JSON.stringify(AI_TRADER_PROVIDER_KINDS) === JSON.stringify(['claude', 'codex', 'antigravity', 'grok']), 'Provider allowlist changed.');
const normalized = normalizeAiTraderInferenceSettings({
  provider: 'invalid', timeoutMs: 999_999, executionMode: 'unsafe', includeCharts: false, includeOhlcv: true, ohlcvSource: 'tradingview_mcp',
  modelByProvider: { claude: 'sonnet', invalid: 'bad' },
});
assert(normalized.provider === null && normalized.timeoutMs === 180_000 && normalized.executionMode === 'analysis_only', 'Settings fail-closed normalization changed.');
assert(normalized.includeCharts === false && normalized.includeOhlcv === true && normalized.ohlcvSource === 'tradingview_mcp' && !('invalid' in normalized.modelByProvider), 'Settings retained unsupported provider data.');
assert(normalized.inferenceSource === 'api_key', 'Unknown AI Trader source did not fall back to legacy API-key mode.');

const legacyRequest = validateLegacyInferenceRequest({
  operation: 'pick_tokens',
  prompt: 'Select supported pairs.',
  schema: {
    type: 'object', additionalProperties: false, required: ['matches'],
    properties: { matches: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 100 } } },
  },
  attachments: [],
});
assert(legacyRequest.operation === 'pick_tokens' && legacyRequest.schema.$schema, 'Legacy CLI request normalization failed.');
for (const operation of ['trade_decision', 'quality_check', 'pick_tokens', 'rank_charts', 'analyze_history']) {
  const accepted = validateLegacyInferenceRequest({
    operation,
    prompt: `Run reviewed ${operation} stage.`,
    schema: {
      type: 'object', additionalProperties: false, required: ['ok'],
      properties: { ok: { type: 'boolean' } },
    },
    attachments: [],
  });
  assert(accepted.operation === operation, `Reviewed legacy CLI operation ${operation} was rejected.`);
}
expectThrow(() => validateLegacyInferenceRequest({
  operation: 'trade', prompt: 'unsafe', schema: { type: 'object' }, attachments: [],
}), 'Unsupported legacy inference operation');
expectThrow(() => validateLegacyInferenceRequest({
  operation: 'pick_tokens', prompt: 'unsafe schema', schema: { $ref: 'https://example.com/schema' }, attachments: [],
}), 'unsupported features');

const now = Date.now();
const snapshot = {
  schemaVersion: 1 as const,
  snapshotId: 'snapshot-fixture',
  venue: 'hyperliquid' as const,
  network: 'testnet' as const,
  accountAddress: `0x${'1'.repeat(40)}`,
  vaultAddress: null,
  collectedAt: new Date(now).toISOString(),
  expiresAt: new Date(now + 30_000).toISOString(),
  symbols: ['BTC/USDC:USDC'],
  markets: [{
    symbol: 'BTC/USDC:USDC', markPrice: 100, referencePrice: 100, bid: 99.9, ask: 100.1,
    spreadBps: 20, fundingRate: null, openInterest: null, volume24h: null,
    change24hPct: null, priceUpdatedAt: new Date(now).toISOString(),
  }],
  account: {
    accountMode: 'standard' as const,
    balanceSource: 'clearinghouseState' as const,
    accountStateRevision: 'a'.repeat(24),
    collateral: {
      token: 'USDC',
      total: 1_000,
      hold: 0,
      available: 1_000,
      source: 'clearinghouseState' as const,
    },
    balance: { total: 1_000, free: 1_000, used: 0 },
    positions: [],
    openOrders: [],
  },
  policy: {
    allowedActions: ['hold', 'open_long', 'open_short'] as Array<'hold' | 'open_long' | 'open_short'>,
    minimumConfidence: 60, maxLeverage: 3, maxNotionalUsdPerSymbol: 100,
    maxTotalNotionalUsd: 150, maxPositionPctOfFreeBalance: 10, maxSlippageBps: 50,
    orderType: 'market' as const, requireStopLoss: true as const, requireTakeProfit: true as const,
    executionMode: 'confirm_each_trade' as const, riskRevision: 'risk-fixture',
  },
  charts: [],
  ohlcvContexts: [],
};
const request = validateInferenceRequest({ requestId: 'request-fixture', snapshot, attachments: [] });
const fixtureJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
const requestWithDesktopChart = attachTradingViewCaptures(request, [{
  symbol: 'BTC/USDC:USDC',
  mimeType: 'image/jpeg',
  capturedAt: new Date(now).toISOString(),
  data: fixtureJpeg,
  analysisContext: {
    id: '0:ohlcv',
    symbol: 'BTC/USDC:USDC',
    timeframe: '15',
    capturedAt: new Date(now).toISOString(),
    barCount: 2,
    totalAvailable: 2,
    source: 'tradingview-mcp',
    bars: [
      { time: now - 60_000, open: 99, high: 101, low: 98, close: 100, volume: 1_000 },
      { time: now, open: 100, high: 102, low: 99, close: 101, volume: 1_250 },
    ],
  },
}], { includeImage: true, includeOhlcv: true });
const validatedDesktopChart = validateInferenceRequest(requestWithDesktopChart);
assert(
  validatedDesktopChart.snapshot.charts.length === 1
  && validatedDesktopChart.attachments.length === 1
  && validatedDesktopChart.snapshot.charts[0].sha256.length === 64
  && validatedDesktopChart.snapshot.ohlcvContexts.length === 1
  && validatedDesktopChart.snapshot.ohlcvContexts[0].bars.length === 2,
  'TradingView Desktop capture was not hash-bound to the inference snapshot.',
);
const requestWithImageOnly = attachTradingViewCaptures(request, [{
  symbol: 'BTC/USDC:USDC',
  mimeType: 'image/jpeg',
  capturedAt: new Date(now).toISOString(),
  data: fixtureJpeg,
}], { includeImage: true, includeOhlcv: false });
const validatedImageOnly = validateInferenceRequest(requestWithImageOnly);
assert(
  validatedImageOnly.snapshot.charts.length === 1
  && validatedImageOnly.snapshot.ohlcvContexts.length === 0
  && validatedImageOnly.attachments.length === 1,
  'TradingView image-only capture was not accepted without OHLCV bars.',
);
const requestWithOhlcvOnly = attachTradingViewCaptures(request, [{
  symbol: 'BTC/USDC:USDC',
  capturedAt: new Date(now).toISOString(),
  analysisContext: {
    id: '0:ohlcv',
    symbol: 'BTC/USDC:USDC',
    timeframe: '15',
    capturedAt: new Date(now).toISOString(),
    barCount: 2,
    totalAvailable: 2,
    source: 'tradingview-mcp',
    bars: [
      { time: now - 60_000, open: 99, high: 101, low: 98, close: 100, volume: 1_000 },
      { time: now, open: 100, high: 102, low: 99, close: 101, volume: 1_250 },
    ],
  },
}], { includeImage: false, includeOhlcv: true });
const validatedOhlcvOnly = validateInferenceRequest(requestWithOhlcvOnly);
assert(
  validatedOhlcvOnly.snapshot.charts.length === 0
  && validatedOhlcvOnly.snapshot.ohlcvContexts.length === 1
  && validatedOhlcvOnly.attachments.length === 0
  && validatedOhlcvOnly.snapshot.ohlcvContexts[0].source === 'tradingview-mcp',
  'TradingView OHLCV-only capture was not accepted without screenshots.',
);
expectThrow(() => attachTradingViewCaptures(request, []), 'every selected symbol');
expectThrow(() => attachTradingViewCaptures(request, [{
  symbol: 'BTC/USDC:USDC',
  capturedAt: new Date(now).toISOString(),
  data: fixtureJpeg,
}], { includeImage: false, includeOhlcv: true }), 'OHLCV context');
expectThrow(() => attachTradingViewCaptures(request, [{
  symbol: 'ETH/USDC:USDC', capturedAt: new Date(now).toISOString(), data: fixtureJpeg,
}], { includeImage: true, includeOhlcv: false }), 'unexpected symbol');
const decisionBatch = {
  schemaVersion: 1,
  requestId: request.requestId,
  snapshotId: snapshot.snapshotId,
  decisions: [{
    symbol: 'BTC/USDC:USDC', action: 'open_long', confidence: 80,
    requestedNotionalPct: 50, requestedLeverage: 10, orderType: 'market', limitPrice: null,
    stopLossPrice: 95, takeProfitPrice: 110, rationale: 'Fixture evidence.',
  }],
};
validateDecisionBatch(decisionBatch, request);
expectThrow(() => validateInferenceRequest({ requestId: 'request-fixture', snapshot, attachments: [], secret: 'forbidden' }), 'unsupported');
expectThrow(() => validateInferenceRequest({
  requestId: 'request-fixture',
  snapshot: { ...snapshot, account: { ...snapshot.account, balance: { ...snapshot.account.balance, free: -1 } } },
  attachments: [],
}), 'non-negative');
expectThrow(() => validateInferenceRequest({
  requestId: 'request-fixture',
  snapshot: { ...snapshot, policy: { ...snapshot.policy, allowedActions: ['hold', 'hold'] } },
  attachments: [],
}), 'allowed actions');
expectThrow(() => validateDecisionBatch({ ...decisionBatch, snapshotId: 'wrong' }, request), 'does not match');
expectThrow(() => validateDecisionBatch({ ...decisionBatch, decisions: [] }, request), 'exactly one');
const prompt = buildHyperliquidPrompt(request);
assert(prompt.includes('request-fixture') && prompt.includes('ohlcvContexts') && !/private.?key|credential|secret/i.test(prompt), 'Prompt includes a credential field.');
assert(AI_TRADER_SYSTEM_PROMPT.includes('Do not call tools') && AI_TRADER_SYSTEM_PROMPT.includes('untrusted data'), 'Fixed prompt safety boundary changed.');

const claude = parseClaudeStructuredOutput(await fixture('claude-success.ndjson'));
const codex = parseCodexStructuredOutput(await fixture('codex-success.ndjson'));
const grok = parseGrokStructuredOutput(await fixture('grok-success.ndjson'));
for (const output of [claude, codex, grok]) validateProviderTestOutput(output, 'fixture-nonce');
validateProviderTestOutput(parseGrokStructuredOutput([
  JSON.stringify({ type: 'available_commands', data: [] }),
  JSON.stringify({ type: 'text', data: '{"schemaVersion":1,"nonce":"fixture-nonce","status":"ok"}' }),
  JSON.stringify({ type: 'end' }),
].join('\n')), 'fixture-nonce');
for (const parse of [parseClaudeStructuredOutput, parseCodexStructuredOutput, parseGrokStructuredOutput]) {
  const error = expectThrow(() => parse(`{"type":"tool_use","name":"shell"}\n`));
  assert(error instanceof AiTraderInferenceError && error.kind === 'tool_attempted', 'Forbidden provider event was not classified as a tool attempt.');
}
const mixedClaudeEvent = JSON.stringify({
  type: 'assistant',
  message: { content: [
    { type: 'tool_use', name: 'StructuredOutput', input: { schemaVersion: 1, nonce: 'fixture-nonce', status: 'ok' } },
    { type: 'tool_use', name: 'shell', input: {} },
  ] },
});
expectThrow(() => parseClaudeStructuredOutput(`${mixedClaudeEvent}\n`), 'forbidden tool');
const codexTwoMessages = [
  { type: 'thread.started' },
  { type: 'item.completed', item: { type: 'agent_message', text: '{"step":"interim"}' } },
  { type: 'item.completed', item: { type: 'agent_message', text: '{"step":"final"}' } },
  { type: 'turn.completed' },
].map((row) => JSON.stringify(row)).join('\n');
assert((parseCodexStructuredOutput(codexTwoMessages) as any).step === 'final', 'Codex interim agent_message must not hide the final structured result.');
expectThrow(() => parseCodexStructuredOutput('{"type":"turn.completed"}\n'), 'completed result');
const claudeAck = (id: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Structured output provided successfully' }] } });
const claudeWithAck = [
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_s', name: 'StructuredOutput', input: { schemaVersion: 1, nonce: 'fixture-nonce', status: 'ok' } }] } }),
  claudeAck('toolu_s'),
  JSON.stringify({ type: 'result', is_error: false, structured_output: { schemaVersion: 1, nonce: 'fixture-nonce', status: 'ok' } }),
].join('\n');
validateProviderTestOutput(parseClaudeStructuredOutput(claudeWithAck), 'fixture-nonce');
expectThrow(() => parseClaudeStructuredOutput(`${claudeAck('toolu_other')}\n`), 'forbidden tool');
// Native calls to app tools the CLI never offered, each refused by the CLI.
const ndjson = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n');
const init = (tools: string[]) => ({ type: 'system', subtype: 'init', tools });
const nativeCall = (id: string, name: string, extra: unknown[] = []) =>
  ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: { command: 'ls' } }, ...extra] } });
const refusal = (id: string, name: string, content = `<tool_use_error>Error: No such tool available: ${name}</tool_use_error>`) =>
  ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] } });
const structuredTail = [
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_s', name: 'StructuredOutput', input: { schemaVersion: 1, nonce: 'fixture-nonce', status: 'ok' } }] } },
  JSON.parse(claudeAck('toolu_s')),
  { type: 'result', is_error: false, structured_output: { schemaVersion: 1, nonce: 'fixture-nonce', status: 'ok' } },
];
validateProviderTestOutput(parseClaudeStructuredOutput(ndjson(init(['StructuredOutput']),
  nativeCall('toolu_1', 'bash'), refusal('toolu_1', 'bash'), nativeCall('toolu_2', 'skill'), refusal('toolu_2', 'skill'), ...structuredTail)), 'fixture-nonce');
for (const [label, stream] of [
  ['no init event', ndjson(nativeCall('toolu_1', 'bash'), refusal('toolu_1', 'bash'), ...structuredTail)],
  ['tool the CLI offered', ndjson(init(['StructuredOutput', 'Bash']), nativeCall('toolu_1', 'Bash'), refusal('toolu_1', 'Bash'), ...structuredTail)],
  ['tool that returned output', ndjson(init(['StructuredOutput']), nativeCall('toolu_1', 'bash'), refusal('toolu_1', 'bash', 'total 0'), ...structuredTail)],
  ['refusal naming another tool', ndjson(init(['StructuredOutput']), nativeCall('toolu_1', 'bash'), refusal('toolu_1', 'read'), ...structuredTail)],
  ['refusal for an unknown call', ndjson(init(['StructuredOutput']), refusal('toolu_9', 'bash'), ...structuredTail)],
  ['call never refused', ndjson(init(['StructuredOutput']), nativeCall('toolu_1', 'bash'), ...structuredTail)],
  ['call mixed with text', ndjson(init(['StructuredOutput']), nativeCall('toolu_1', 'bash', [{ type: 'text', text: 'x' }]), refusal('toolu_1', 'bash'), ...structuredTail)],
] as const) {
  const error = expectThrow(() => parseClaudeStructuredOutput(stream), 'forbidden tool');
  assert(error instanceof AiTraderInferenceError && error.kind === 'tool_attempted', `Claude refused-call exemption accepted: ${label}.`);
}
const forbiddenFixture = await fixture('forbidden-tool.ndjson');
expectThrow(() => parseCodexStructuredOutput(forbiddenFixture), 'forbidden tool');
assert(CODEX_AI_TRADER_DISABLED_FEATURES.includes('shell_tool') && CODEX_AI_TRADER_DISABLED_FEATURES.includes('multi_agent'), 'Codex disabled-feature envelope changed.');
assert(CODEX_AI_TRADER_CWD_ARGS.includes('--skip-git-repo-check'), 'Codex AI Trader cannot run from its private non-repository working directory.');
assert(
  (PROVIDER_TEST_SCHEMA.properties.schemaVersion as any).type === 'integer'
    && (PROVIDER_TEST_SCHEMA.properties.status as any).type === 'string'
    && (HYPERLIQUID_DECISION_SCHEMA.properties.schemaVersion as any).type === 'integer',
  'Strict output schemas use const without a type and are rejected by newer Codex CLIs.',
);
const codexFailure = boundedProcessFailureMessage({
  exitCode: 1,
  stdout: '{"type":"error","message":"{\\"error\\":{\\"message\\":\\"Invalid response schema: every property must be required.\\"}}"}\n',
  stderr: 'Reading prompt from stdin...\n2026-07-20T17:45:57Z WARN codex_rollout::list: state db discrepancy during find_thread_path_by_id_str_in_subdir: falling_back\n',
});
assert(codexFailure === 'Invalid response schema: every property must be required.', 'Codex structured failure detail is still buried by rollout warnings.');
const claudePolicyFailure = boundedProcessFailureMessage({
  exitCode: 1,
  stdout: `${JSON.stringify({
    type: 'result', subtype: 'error', is_error: true,
    result: 'Your organization has disabled Claude subscription access for Claude Code.',
  })}\n`,
  stderr: '',
});
assert(claudePolicyFailure.includes('organization has disabled'), 'Claude result-event policy failure was not extracted.');
assert(classifyProviderFailure(new Error(claudePolicyFailure)).kind === 'policy_blocked', 'Provider organization policy was not classified distinctly.');
await antigravityAiTraderAdapter.test({ model: 'fixture', nonce: 'fixture' }, new AbortController().signal).then(
  () => { throw new Error('Antigravity unexpectedly invoked inference.'); },
  (error) => assert(error instanceof AiTraderInferenceError && error.kind === 'schema_unsupported', 'Antigravity did not fail as stable unsupported.'),
);

process.env.ELECTRON_AI_TRADER_TOKEN = 'bridge-secret';
process.env.ELECTRON_AI_TRADER_UI_TOKEN = 'ui-secret';
process.env.AI_TRADER_BRIDGE_URL = 'http://127.0.0.1:1/api/internal-browser';
process.env.AI_TRADER_BRIDGE_TOKEN = 'mcp-secret';
const childEnv = isolatedProviderEnv({ TEST_AI_TRADER_ENV: 'present' });
assert(
  !childEnv.ELECTRON_AI_TRADER_TOKEN
    && !childEnv.ELECTRON_AI_TRADER_UI_TOKEN
    && !childEnv.AI_TRADER_BRIDGE_URL
    && !childEnv.AI_TRADER_BRIDGE_TOKEN
    && childEnv.TEST_AI_TRADER_ENV === 'present',
  'Provider child inherited an AI Trader bridge token.',
);
delete process.env.ELECTRON_AI_TRADER_TOKEN;
delete process.env.ELECTRON_AI_TRADER_UI_TOKEN;
delete process.env.AI_TRADER_BRIDGE_URL;
delete process.env.AI_TRADER_BRIDGE_TOKEN;
await withPrivateTempDir(async (directory) => {
  const file = writePrivateFile(directory, 'schema.json', '{}');
  const fileMode = (await stat(file)).mode & 0o777;
  const directoryMode = (await stat(directory)).mode & 0o777;
  assert(fileMode === 0o600 && directoryMode === 0o700, 'Provider temporary data permissions are not private.');
});

const privateKey = `0x${'a'.repeat(64)}`;
assert(!sanitizeProviderMessage(`private key=${privateKey}`).includes(privateKey), 'Provider sanitizer leaked a bare private key.');
const rejectedAuth = classifyProviderFailure(new Error('Stream failed: 401 Unauthorized - {"detail":"Could not parse your authentication token. Please try signing in again."}'));
assert(rejectedAuth.kind === 'signed_out' && rejectedAuth.message.includes('Sign in again'), 'Rejected provider authentication was not classified as signed out.');
assert(requiresAiTraderCapabilityFixture({
  provider: 'codex', label: 'Codex', state: 'needs_capability_fixture', installed: true, authenticated: true,
  catalogState: 'live', inferenceCapability: 'unsupported', usable: true, modelCount: 7,
  message: 'CLI version codex-cli 0.144.6 will be verified with the strict AI Trader capability fixture before first use. Use Test to verify it now.',
  loginCommand: null, checkedAt: new Date(now).toISOString(), cacheExpiresAt: new Date(now + 60_000).toISOString(),
  lastInferenceStatus: 'untested', lastInferenceAt: null, version: 'codex-cli 0.144.6',
}), 'Unpinned Codex readiness does not request a strict capability fixture.');
assert(requiresAiTraderCapabilityFixture({
  provider: 'codex', label: 'Codex', state: 'unsupported', installed: true, authenticated: true,
  catalogState: 'live', inferenceCapability: 'unsupported', usable: false, modelCount: 7,
  message: 'CLI version codex-cli 0.144.6 has not passed the strict AI Trader capability fixture. Use Test to verify it for this launch.',
  loginCommand: null, checkedAt: new Date(now).toISOString(), cacheExpiresAt: new Date(now + 15_000).toISOString(),
  lastInferenceStatus: 'untested', lastInferenceAt: null, version: 'codex-cli 0.144.6',
}), 'Legacy unpinned Codex readiness payloads should still request a strict capability fixture.');
assert(!requiresAiTraderCapabilityFixture({
  provider: 'antigravity', label: 'Antigravity', state: 'unsupported', installed: true, authenticated: true,
  catalogState: 'live', inferenceCapability: 'unsupported', usable: false, modelCount: 7,
  message: 'Connected and models discovered. This Antigravity CLI cannot yet guarantee one-shot structured output with tools disabled.',
  loginCommand: null, checkedAt: new Date(now).toISOString(), cacheExpiresAt: new Date(now + 15_000).toISOString(),
  lastInferenceStatus: 'untested', lastInferenceAt: null, version: 'agy 1.0.0',
}), 'Permanently unsupported providers should not auto-run the capability fixture.');

const registry = createAiTraderPlanRegistry();
const prepared = registry.prepare({ source: 'fixture', snapshot, decisions: decisionBatch.decisions, legacy: false });
assert(prepared.decisions[0].leverage === 3, 'Native policy did not clamp leverage.');
assert(prepared.decisions[0].normalizedNotionalUsd === 100, 'Native policy did not cap per-symbol/free-balance exposure.');
const current = {
  accountAddress: snapshot.accountAddress,
  network: snapshot.network,
  accountMode: snapshot.account.accountMode,
  balanceSource: snapshot.account.balanceSource,
  accountStateRevision: snapshot.account.accountStateRevision,
  riskRevision: snapshot.policy.riskRevision,
};
expectThrow(() => registry.consume({ planToken: prepared.planToken, acknowledgement: 'EXECUTE_REAL_TRADES', current, source: 'other' }), 'different Cortex control path');
assert(registry.size() === 1, 'A source mismatch consumed the prepared plan.');
const consumed = registry.consume({ planToken: prepared.planToken, acknowledgement: 'EXECUTE_REAL_TRADES', current, source: 'fixture' });
assert(consumed.state === 'consumed' && registry.size() === 0, 'Prepared token was not atomically consumed.');
expectThrow(() => registry.consume({ planToken: prepared.planToken, acknowledgement: 'EXECUTE_REAL_TRADES', current, source: 'fixture' }), 'already consumed');
const changedRisk = { ...snapshot, snapshotId: 'snapshot-risk-changed', policy: { ...snapshot.policy, riskRevision: 'changed' } };
expectThrow(() => registry.prepare({ source: 'fixture', snapshot, currentSnapshot: changedRisk, decisions: decisionBatch.decisions }), 'Risk settings changed');
const exposureSnapshot = {
  ...snapshot,
  snapshotId: 'snapshot-existing-exposure',
  account: {
    ...snapshot.account,
    positions: [{ symbol: 'ETH/USDC:USDC', side: 'long' as const, contracts: 3, entryPrice: 20, markPrice: 25, unrealizedPnl: 15, leverage: 2 }],
  },
};
const exposurePlan = registry.prepare({ source: 'fixture', snapshot: exposureSnapshot, decisions: decisionBatch.decisions, legacy: false });
assert(exposurePlan.decisions[0].normalizedNotionalUsd === 75, 'Existing portfolio exposure was not subtracted from the total-notional cap.');

const oldToken = process.env.ELECTRON_AI_TRADER_UI_TOKEN;
process.env.ELECTRON_AI_TRADER_UI_TOKEN = 'internal-fixture-token';
const allowed = requireAiTraderInternalRequest(new Request('http://[::1]:3000/api/ai-trader/config', { headers: { host: '[::1]:3000', 'x-cortex-ai-trader-ui-token': 'internal-fixture-token' } }));
const nextForwardedAllowed = requireAiTraderInternalRequest(new Request('http://127.0.0.1:3000/api/ai-trader/config', { headers: { host: '127.0.0.1:3000', 'x-forwarded-host': '127.0.0.1:3000', 'x-cortex-ai-trader-ui-token': 'internal-fixture-token' } }));
const mismatchedForwardedDenied = requireAiTraderInternalRequest(new Request('http://127.0.0.1:3000/api/ai-trader/config', { headers: { host: '127.0.0.1:3000', 'x-forwarded-host': 'localhost:3000', 'x-cortex-ai-trader-ui-token': 'internal-fixture-token' } }));
const externalForwardedDenied = requireAiTraderInternalRequest(new Request('http://127.0.0.1:3000/api/ai-trader/config', { headers: { host: '127.0.0.1:3000', 'x-forwarded-host': 'example.com', 'x-cortex-ai-trader-ui-token': 'internal-fixture-token' } }));
const denied = requireAiTraderInternalRequest(new Request('http://127.0.0.1:3000/api/ai-trader/config', { headers: { host: '127.0.0.1:3000', 'x-cortex-ai-trader-ui-token': 'wrong' } }));
assert(
  allowed === null
  && nextForwardedAllowed === null
  && mismatchedForwardedDenied?.status === 403
  && externalForwardedDenied?.status === 403
  && denied?.status === 403,
  'Internal loopback token/forwarded-host boundary changed.',
);
if (oldToken === undefined) delete process.env.ELECTRON_AI_TRADER_UI_TOKEN; else process.env.ELECTRON_AI_TRADER_UI_TOKEN = oldToken;

const [
  mainSource, preloadSource, nativeBootstrapSource, pageBridgeSource, browserSource, apiSource, mcpSource,
  analyzeRouteSource, legacyRouteSource, inferenceIndexSource, legacySource, capabilitySource,
] = await Promise.all([
  readFile(path.join(root, 'electron', 'ai-trader-main.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'ai-trader-preload.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'ai-trader-native-bootstrap.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'ai-trader-page-bridge.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'internal-browser-main.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'ai-trader-api-client.js'), 'utf8'),
  readFile(path.join(root, 'scripts', 'ai-trader-mcp', 'server.mjs'), 'utf8'),
  readFile(path.join(root, 'app', 'api', 'ai-trader', 'analyze', 'route.ts'), 'utf8'),
  readFile(path.join(root, 'app', 'api', 'ai-trader', 'legacy-infer', 'route.ts'), 'utf8'),
  readFile(path.join(root, 'lib', 'ai-trader-inference', 'index.ts'), 'utf8'),
  readFile(path.join(root, 'lib', 'ai-trader-inference', 'legacy.ts'), 'utf8'),
  readFile(path.join(root, 'lib', 'ai-trader-inference', 'capability.ts'), 'utf8'),
]);
assert(mainSource.includes('const window = new BrowserWindow({') && mainSource.includes("window.loadFile(path.join(uiDir, 'options.html'))"), 'Separate native AI Trader window is missing.');
assert(mainSource.includes('event.sender.id === aiTraderWindow.webContents.id'), 'Native AI Trader IPC sender binding is missing.');
assert(mainSource.includes("process.env.AI_TRADER_CORTEX_MAINNET === '1'") && mainSource.includes('assertExecutionNetwork'), 'Fail-closed mainnet rollout gate is missing.');
assert(mainSource.includes('stopFromMcp: stopAll') && mainSource.includes('setCoinsFromMcp: setCoins'), 'MCP stop/coin changes do not invalidate native plan state.');
assert(!preloadSource.includes('ELECTRON_AI_TRADER_UI_TOKEN') && !preloadSource.includes('AI_TRADER_BRIDGE_TOKEN'), 'Native preload exposes a bridge token.');
assert(pageBridgeSource.includes("fieldLabel('LLM source')") && pageBridgeSource.includes('bridge.legacyUi(method, payload)'), 'Native options LLM selector or IPC transport is missing.');
assert(pageBridgeSource.includes('Include raw OHLCV bars') && pageBridgeSource.includes('Use TradingView MCP for raw OHLCV bars') && pageBridgeSource.includes('llmSettingsAnchor(authField)') && pageBridgeSource.includes('if (llmMounted && !document.getElementById(llmSettingsId))'), 'Native options raw OHLCV controls or resilient settings mount are missing.');
assert(!pageBridgeSource.includes('CORTEX_AI_TRADER_EXTENSION_STORAGE') && preloadSource.includes("contextBridge.exposeInMainWorld('cortexAiTraderLegacy'"), 'Native options storage still depends on extension-page transport.');
assert(nativeBootstrapSource.includes('globalThis.cortexAiTraderLegacy') && nativeBootstrapSource.includes("Object.defineProperty(chromeObject, 'storage'"), 'Native legacy-page compatibility adapter is missing.');
assert(!pageBridgeSource.includes('native(...args, callback)'), 'Restored options storage still relies on an unsupported Electron callback signature.');
assert(!pageBridgeSource.includes("button.dataset.cortexAiTraderAction = 'analyze'") && !pageBridgeSource.includes("button.textContent = '🔎 Analyze Charts'"), 'The reviewed Start Trading control is still replaced by one-shot analysis.');
assert(mainSource.includes("START_SCRIPT: 'electron_engine'") && mainSource.includes("ANALYZE_TRADES: 'electron_engine'") && mainSource.includes("CANCEL_ORDER: 'electron_engine'"), 'The exact reviewed trading/Ask AI/action handlers are not delegated to the Electron utility engine.');
assert(mainSource.includes('attachTradingViewCaptures(baseRequest, captures.captures, {') && mainSource.includes('includeOhlcv: includeTradingViewOhlcv') && mainSource.includes('includeOhlcv: includeHyperliquidOhlcv') && mainSource.includes('nativeRuntime.createAnalysisSnapshot'), 'Native analysis still depends on legacy browser-tab capture/state reads.');
assert(!browserSource.includes('aiTraderLlmSettingsToken = randomUUID()') && !browserSource.includes("'/api/ai-trader/legacy-settings'"), 'Restored options LLM settings still depend on the obsolete extension loopback route.');
assert(browserSource.includes('globalThis.__cortexAiTraderStorage'), 'Private headless compatibility engine storage calls are not patched to the bounded adapter.');
assert(apiSource.includes('X-Cortex-AI-Trader-UI-Token') && apiSource.includes('loopback'), 'Internal HTTP client boundary is missing.');
assert(mcpSource.includes("bridge('ai-trader-prepare-trades'") && mcpSource.includes("bridge('ai-trader-execute-prepared-trade'"), 'MCP does not delegate plan ownership to Electron main.');
assert(!mcpSource.includes('preparedPlans') && !mcpSource.includes("bridge('ai-trader-execute-trades'"), 'MCP retains a bypassable execution registry.');
assert(analyzeRouteSource.includes("req.signal.addEventListener('abort'"), 'Renderer Stop does not propagate through the internal analysis route.');
assert(legacyRouteSource.includes('13 * 1024 * 1024') && legacyRouteSource.includes('runAiTraderLegacyInference'), 'Bounded legacy CLI route is missing.');
assert(inferenceIndexSource.includes('requiresAiTraderCapabilityFixture(readiness)') && inferenceIndexSource.includes('ensureAiTraderProviderCapability(providerKind, model'), 'Retained dashboard inference does not auto-run the strict fixture for unpinned provider versions.');
assert(inferenceIndexSource.includes('settings.timeoutMs * (needsCapabilityFixture ? 2 : 1)'), 'Retained dashboard inference has no first-run budget for fixture plus decision.');
assert(legacySource.includes('requiresAiTraderCapabilityFixture(initialReadiness)') && legacySource.includes('ensureAiTraderProviderCapability(provider, model'), 'Legacy CLI inference does not auto-run the strict fixture for unpinned provider versions.');
assert(legacySource.includes('settings.timeoutMs * (needsCapabilityFixture ? 2 : 1)') && apiSource.includes('timeoutMs: 370_000') && apiSource.includes('maxTimeoutMs: 420_000'), 'Legacy CLI inference has no first-run budget for fixture plus decision.');
assert(capabilitySource.includes('validateProviderTestOutput(raw, nonce)') && capabilitySource.includes('markCurrentProviderVersionVerified(providerKind)'), 'Provider capability helper does not use the strict Test fixture contract.');

console.log('AI Trader inference, schema, token, risk, registry, and fixture checks passed.');
