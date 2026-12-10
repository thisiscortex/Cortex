import assert from 'node:assert/strict';
// @ts-expect-error bun:test is provided by this isolated verifier runtime.
import { mock } from 'bun:test';

const prompts: string[] = [];
const sourceIds: string[] = [];
mock.module('../lib/settings', () => ({ loadSettings: () => ({ defaultProvider: 'codex', agentModelByProvider: { codex: 'fixture' }, agentReasoningByProvider: { codex: 'medium' } }) }));
mock.module('../lib/agent-models', () => ({ resolveAgentTurnConfig: async () => ({ model: 'fixture', reasoning: 'medium' }) }));
mock.module('../lib/headless-structured-inference', () => ({ runHeadlessStructuredInference: async (input: { prompt: string; systemPrompt: string }) => {
  prompts.push(input.prompt);
  assert.match(input.systemPrompt, /Use no tools/);
  return { name: 'Compiler fixture', summary: 'Source-grounded fixture', domains: ['Testing'], principles: [0, 1, 2].map(index => ({ title: `Principle ${index}`, description: 'Ground decisions in evidence.', evidenceSourceIds: [...sourceIds] })), perspectiveMarkdown: '# Evidence\n'.repeat(60), calibration: { question: 'How should uncertainty be tested?', expectedAnswerPoints: ['State assumptions', 'Test reversibly', 'Measure outcomes'] } };
} }));
const { compilePerspective } = await import('../lib/perspectives/compiler');
const { validateBrainBuild } = await import('../lib/perspectives/build');
const source = (id: string, length: number) => ({ id, kind: 'manual' as const, title: id, transcript: `${id}:`.padEnd(length, 'x') });
async function compile(sources: ReturnType<typeof source>[]) {
  sourceIds.splice(0, sourceIds.length, ...sources.map(row => row.id));
  await compilePerspective({ name: 'Compiler fixture', sources });
  return prompts.at(-1)!;
}
for (const length of [200, 499]) {
  const accepted = validateBrainBuild({ kind: 'manual', name: 'Compiler fixture', categories: ['thinkers'], sources: [{ title: 'Short source', transcript: 'Evidence:'.padEnd(length, 'x') }] });
  assert.equal(accepted.kind, 'manual');
  const short = source(`short-${length}`, length);
  const prompt = await compile([short]);
  assert.ok(prompt.includes(short.transcript), `${length}-character source reaches the actual inference prompt`);
}
const mixed = [source('short-first', 200), source('long-second', 1000)];
const mixedPrompt = await compile(mixed);
for (const row of mixed) assert.ok(mixedPrompt.includes(row.transcript), 'short first source must not discard later evidence');
const uneven = [source('large-selected', 100_000), source('small-selected', 1_000)];
const unevenPrompt = await compile(uneven);
for (const row of uneven) assert.ok(unevenPrompt.includes(row.transcript), 'all selected source text reaches inference when the aggregate fits the budget');
const large = Array.from({ length: 20 }, (_, index) => source(`large-${index}`, 128 * 1024));
const largePrompt = await compile(large);
const blocks = [...largePrompt.matchAll(/<source id="([^"]+)" title=[^\n]+>\n([\s\S]*?)\n<\/source>/g)];
assert.equal(blocks.length, 20, 'all budgeted sources retain a block');
assert.ok(blocks.reduce((total, match) => total + match[2].length, 0) <= 180_000, 'source character budget remains enforced');
const calls = prompts.length;
await assert.rejects(compilePerspective({ name: 'Compiler fixture', sources: [] }), /at least one source/);
assert.equal(prompts.length, calls, 'no inference without sources');
console.log('Brain compiler passed: accepted 200/499-character evidence and later sources reach inference; 180k source budget retained.');
