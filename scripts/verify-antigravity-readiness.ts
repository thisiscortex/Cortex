import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE,
  assertAgyReady,
  parseAgyModelsOutput,
  type AgyModelsResult,
} from '@/lib/antigravity-cli-auth';

function probe(overrides: Partial<AgyModelsResult>): AgyModelsResult {
  return { ok: false, output: '', durationMs: 1, ...overrides };
}

// A slow model catalog must not block an actual `agy -p` turn: the turn itself
// remains the authoritative readiness check after the advisory probe fails.
assert.doesNotThrow(() => assertAgyReady(probe({ kind: 'timeout' })));
assert.doesNotThrow(() => assertAgyReady(probe({ kind: 'error', output: 'catalog temporarily unavailable' })));
assert.doesNotThrow(() => assertAgyReady(probe({ ok: true, output: '' })));
assert.throws(
  () => assertAgyReady(probe({ kind: 'missing', output: 'ENOENT: agy not found' })),
  { code: 'ANTIGRAVITY_CLI_NOT_INSTALLED' },
);
assert.throws(
  () => assertAgyReady(probe({ kind: 'signed_out', output: 'authentication required' })),
  { code: ANTIGRAVITY_CLI_LOGIN_REQUIRED_CODE },
);
assert.deepEqual(parseAgyModelsOutput([
  'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
  'claude-sonnet-4.6-thinking\tClaude Sonnet 4.6 (Thinking)',
  'Gemini 3.5 Flash (Medium)',
].join('\n')), [
  'Gemini 3.8 Flash (High)',
  'Claude Sonnet 4.6 (Thinking)',
  'Gemini 3.5 Flash (Medium)',
]);
const source = fs.readFileSync(path.join(process.cwd(), 'lib', 'antigravity-cli-auth.ts'), 'utf8');
assert.match(source, /void inspectAgyModels\(\)/);

// Turns queued behind another Antigravity turn must not take its new conversation as their own:
// the baseline and the readiness probe may only start once the MCP config lock is held.
const runner = fs.readFileSync(path.join(process.cwd(), 'lib', 'antigravity-cli-runner.ts'), 'utf8');
const locked = runner.slice(runner.indexOf('await withTemporaryCortexMcps('), runner.indexOf('probeReadiness();', runner.indexOf('await withTemporaryCortexMcps(')));
assert.match(locked, /cachedConversationBeforeRun = latestConversationForCwd\(cwd\)/, 'the conversation baseline is taken inside the lock');
assert.match(locked, /readinessTimer = setInterval\(probeReadiness, 50\)/, 'the probe starts inside the lock');
assert.doesNotMatch(runner.slice(0, runner.indexOf('await withTemporaryCortexMcps(')).replace(/\/\/.*$/gm, ''), /readinessTimer = setInterval|cachedConversationBeforeRun = latestConversationForCwd/, 'nothing probes before the lock is held');

console.log('Antigravity readiness verification passed.');
