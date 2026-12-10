import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GET } from '../app/api/session/usage-self/route';
import { registerApprovalTurn, unregisterApprovalTurn } from '../lib/approval-registry';
import { mintInternalBrowserCapability } from '../lib/internal-browser-capability';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';
import { buildUsageSessionRows } from '../lib/usage/aggregate';
import { parseAntigravityUsageFile } from '../lib/usage/antigravity-scanner';
import { parseClaudeUsageFile } from '../lib/usage/claude-scanner';
import { parseCodexUsageFile, parseMetaUsageFile } from '../lib/usage/codex-scanner';
import { readCurrentSessionUsage } from '../lib/usage/session-usage';
import type { EngineKind } from '../lib/engines/types';
import type { UsageFileSummary } from '../lib/usage/types';
import { apiTokens } from '../lib/usage/util';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-usage-'));
const timestamp = '2026-09-10T12:00:00.000Z';
const later = '2026-09-10T12:00:02.000Z';
const origin = 'http://localhost:3100';

function write(file: string, lines: unknown[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return file;
}

try {
  const claudeId = 'claude-fixture';
  const assistant = (id: string, at: string, input: number) => ({
    type: 'assistant', timestamp: at, sessionId: claudeId, cwd: root, requestId: `request-${id}`,
    message: { id, model: 'claude-opus-5', usage: { input_tokens: input, output_tokens: 10 } },
  });
  const claudeFile = write(path.join(root, `${claudeId}.jsonl`), [
    assistant('one', timestamp, 100), assistant('one', timestamp, 100), assistant('two', later, 200),
  ]);
  const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, total_tokens: input + output, cached_input_tokens: 0 });
  const codexFile = (id: string) => write(path.join(root, `rollout-${id}.jsonl`), [
    { type: 'session_meta', payload: { id, cwd: root } },
    { type: 'turn_context', payload: { model: 'gpt-6-sol' } },
    { type: 'event_msg', timestamp, payload: { type: 'token_count', info: { last_token_usage: usage(100, 10), total_token_usage: usage(100, 10) } } },
    { type: 'event_msg', timestamp: later, payload: { type: 'token_count', info: { last_token_usage: usage(200, 20), total_token_usage: usage(300, 30) } } },
  ]);
  const codexPath = codexFile('codex-fixture');
  const metaPath = codexFile('meta-fixture');
  const agyId = 'antigravity-fixture';
  const agyPath = write(path.join(root, agyId, '.system_generated/logs/transcript_full.jsonl'), [
    { type: 'ASSISTANT_RESPONSE', source: 'MODEL', step_index: 1, model: 'gemini-3.8-flash', created_at: timestamp, content: 'First answer.' },
    { type: 'ASSISTANT_RESPONSE', source: 'MODEL', step_index: 2, model: 'gemini-3.8-flash', created_at: later, content: 'Second answer.' },
    { type: 'USER_INPUT', source: 'USER', step_index: 3, model: 'gemini-3.8-flash', created_at: '2026-09-10T12:00:03.000Z', content: 'Next question.' },
  ]);
  const fixtures: Array<{ provider: EngineKind; sessionId: string; file: string; parse: (file: string, stat: fs.Stats) => Promise<UsageFileSummary> }> = [
    { provider: 'claude', sessionId: claudeId, file: claudeFile, parse: parseClaudeUsageFile },
    { provider: 'codex', sessionId: 'codex-fixture', file: codexPath, parse: parseCodexUsageFile },
    { provider: 'meta', sessionId: 'meta-fixture', file: metaPath, parse: parseMetaUsageFile },
    { provider: 'antigravity', sessionId: agyId, file: agyPath, parse: parseAntigravityUsageFile },
  ];
  for (const fixture of fixtures) {
    const response = await readCurrentSessionUsage({
      provider: fixture.provider, slug: 'fixture', sessionId: fixture.sessionId, scope: 'both',
      engine: { getSessionFilePath: () => fixture.file },
    });
    assert.equal(response.supported, true);
    if (!response.supported) continue;
    const parsed = await fixture.parse(fixture.file, fs.statSync(fixture.file));
    const rows = buildUsageSessionRows({ scannedAt: timestamp, files: { [fixture.file]: parsed } });
    assert.equal(rows.length, 1, `${fixture.provider} should have one dashboard session row`);
    assert.deepEqual(response.session!.tokens, rows[0].tokens);
    assert.equal(response.session!.costUsd, rows[0].costUsd);
    assert.equal(response.session!.events, rows[0].events);
    const lastAssistantEvent = parsed.events.filter((event) => fixture.provider !== 'antigravity' || event.tokens.output > 0).at(-1)!;
    assert.deepEqual(response.lastMessage?.tokens, apiTokens(lastAssistantEvent.tokens));
    assert.equal(response.lastMessage?.timestamp, later);
    const previous = await readCurrentSessionUsage({
      provider: fixture.provider, slug: 'fixture', sessionId: fixture.sessionId,
      scope: 'last-message', completedBefore: Date.parse(later),
      engine: { getSessionFilePath: () => fixture.file },
    });
    assert.equal(previous.supported, true);
    if (previous.supported) {
      assert.equal(previous.lastMessage?.timestamp, timestamp);
      assert.equal('session' in previous, false);
    }
  }

  for (const provider of ['local', 'grok', 'kimi'] as const) {
    const result = await readCurrentSessionUsage({ provider, slug: 'unused', sessionId: 'unused', scope: 'both' });
    assert.equal(result.supported, false);
    if (!result.supported) assert.match(result.reason, /do not record token usage/);
  }
  const localContext = await readCurrentSessionUsage({ provider: 'local', slug: 'fixture', sessionId: 'local-fixture', scope: 'both',
    engine: { getContextStatus: () => ({ usedTokens: 200, limitTokens: 1000, source: 'provider', canCompact: false, automaticCompaction: false }) },
  });
  assert.equal(localContext.supported, false);
  assert.deepEqual(localContext.context, { usedTokens: 200, limitTokens: 1000 });

  const turnId = 'usage-verifier-turn';
  const sessionId = 'usage-verifier-session';
  registerApprovalTurn({ turnId, sessionId, send: () => {} });
  registerActiveTurn({ turnId, provider: 'grok', slug: 'fixture', sessionId });
  const request = (capability: string) => new Request(`${origin}/api/session/usage-self?scope=both`, {
    headers: { 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
  });
  try {
    assert.equal((await GET(request(mintInternalBrowserCapability('foreign-session', origin)))).status, 403);
    const own = await GET(request(mintInternalBrowserCapability(sessionId, origin)));
    assert.equal(own.status, 200);
    assert.equal((await own.json()).supported, false);
  } finally {
    unregisterApprovalTurn(turnId);
    unregisterActiveTurn(turnId);
  }

  console.log('session usage verification passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
