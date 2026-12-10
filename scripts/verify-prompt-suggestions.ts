/**
 * Prompt suggestions (predicted next message): text cleanup, the per-session
 * slot registry, the Codex `thread/sample` producer, and en/vi/fr strings.
 * Run: bun scripts/verify-prompt-suggestions.ts
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import en from '../messages/en.json';
import fr from '../messages/fr.json';
import vi from '../messages/vi.json';
import {
  beginPromptSuggestion,
  cancelPromptSuggestion,
  cleanPromptSuggestion,
  resetPromptSuggestionsForTest,
  settlePromptSuggestion,
  takePromptSuggestion,
} from '../lib/prompt-suggestions';
import { CODEX_SUGGESTION_PROMPT, startCodexPromptSuggestion, type CodexSampleClient } from '../lib/engines/codex-prompt-suggestion';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

// --- cleanup -------------------------------------------------------------
assert.equal(cleanPromptSuggestion('  start with step 1 '), 'start with step 1');
assert.equal(cleanPromptSuggestion('"Let\'s start with step 1."'), 'Let\'s start with step 1.');
assert.equal(cleanPromptSuggestion('User: run the tests'), 'run the tests');
assert.equal(cleanPromptSuggestion('“run the tests”'), 'run the tests');
assert.equal(cleanPromptSuggestion('NONE'), null);
assert.equal(cleanPromptSuggestion('none.'), null);
assert.equal(cleanPromptSuggestion(''), null);
assert.equal(cleanPromptSuggestion(null), null);
assert.equal(cleanPromptSuggestion('a\n b\t c'), 'a b c');
assert.equal(cleanPromptSuggestion('Run the tests', 'run the  tests'), null, 'a repeat of the last message is dropped');
assert.equal(cleanPromptSuggestion('x'.repeat(400)), null, 'a long answer is not a message');
const long = cleanPromptSuggestion(`${'word '.repeat(30)}end`);
assert.ok(long && long.length <= 121 && long.endsWith('…'), 'over-long suggestions are cut at a word');

// --- registry ------------------------------------------------------------
resetPromptSuggestionsForTest();
assert.equal(await takePromptSuggestion('codex', 't1', { timeoutMs: 1000 }), null, 'no slot answers at once');

let token = beginPromptSuggestion('claude', 's1');
settlePromptSuggestion('claude', 's1', token, 'next please');
assert.equal(await takePromptSuggestion('claude', 's1', { timeoutMs: 1000 }), 'next please');
assert.equal(await takePromptSuggestion('claude', 's1', { timeoutMs: 1000 }), null, 'a read consumes the slot');

token = beginPromptSuggestion('claude', 's2');
const waiting = takePromptSuggestion('claude', 's2', { timeoutMs: 1000 });
setTimeout(() => settlePromptSuggestion('claude', 's2', token, 'later'), 10);
assert.equal(await waiting, 'later', 'a waiter gets a suggestion that lands later');

const stale = beginPromptSuggestion('claude', 's3');
let cancelledOld = false;
beginPromptSuggestion('claude', 's3', () => { cancelledOld = true; });
settlePromptSuggestion('claude', 's3', stale, 'old turn');
assert.equal(await takePromptSuggestion('claude', 's3', { timeoutMs: 20 }), null, 'an older turn cannot fill a newer slot');
assert.equal(cancelledOld, false);

let cancelled = 0;
beginPromptSuggestion('codex', 't2', () => { cancelled += 1; });
cancelPromptSuggestion('codex', 't2');
assert.equal(cancelled, 1, 'cancel reaches the producer');
assert.equal(await takePromptSuggestion('codex', 't2', { timeoutMs: 1000 }), null);

let replaced = 0;
beginPromptSuggestion('codex', 't3', () => { replaced += 1; });
beginPromptSuggestion('codex', 't3');
assert.equal(replaced, 1, 'a new turn cancels the previous pending slot');

beginPromptSuggestion('codex', 't4');
const controller = new AbortController();
const aborted = takePromptSuggestion('codex', 't4', { timeoutMs: 5000, signal: controller.signal });
controller.abort();
assert.equal(await aborted, null, 'an aborted wait resolves null');

token = beginPromptSuggestion('claude', 's5');
settlePromptSuggestion('claude', 's5', token, null);
assert.equal(await takePromptSuggestion('claude', 's5', { timeoutMs: 1000 }), null, 'an empty result answers at once');

assert.equal(await takePromptSuggestion('claude', 'never', { timeoutMs: 1000 }), null);
beginPromptSuggestion('claude', 's6');
const started = Date.now();
assert.equal(await takePromptSuggestion('claude', 's6', { timeoutMs: 30 }), null, 'a wait times out');
assert.ok(Date.now() - started < 500);

// --- Codex producer -------------------------------------------------------
type Call = { method: string; params: any; id: number };
function fakeClient(answers: Array<(params: any) => Promise<any>>): CodexSampleClient & { calls: Call[] } {
  let nextId = 1;
  const calls: Call[] = [];
  let sampleIndex = 0;
  const run = (method: string, params: any, id: number) => {
    calls.push({ method, params, id });
    if (method === 'thread/sample') return answers[Math.min(sampleIndex++, answers.length - 1)](params);
    return Promise.resolve({});
  };
  return {
    calls,
    isAlive: () => true,
    request: (method, params) => run(method, params, nextId++),
    requestWithId(method, params) {
      const id = nextId++;
      return { id, result: run(method, params, id) };
    },
  };
}

resetPromptSuggestionsForTest();
let client = fakeClient([async () => ({ text: '"Let\'s start with step 1."' })]);
startCodexPromptSuggestion(client, 'codex', 'th1', 'turn1', 'plan it');
assert.equal(await takePromptSuggestion('codex', 'th1', { timeoutMs: 1000 }), 'Let\'s start with step 1.');
assert.deepEqual(client.calls[0].params, {
  threadId: 'th1', expectedTurnId: 'turn1', prompt: CODEX_SUGGESTION_PROMPT, effort: 'low', disableMcp: true,
});
assert.ok(Buffer.byteLength(CODEX_SUGGESTION_PROMPT) <= 4000, 'thread/sample caps the prompt at 4000 bytes');

client = fakeClient([
  async () => { throw new Error('sample source must be idle'); },
  async () => ({ text: 'run the tests' }),
]);
startCodexPromptSuggestion(client, 'codex', 'th2', 'turn2', 'x');
assert.equal(await takePromptSuggestion('codex', 'th2', { timeoutMs: 3000 }), 'run the tests', 'a not-idle source is retried');
assert.equal(client.calls.filter((c) => c.method === 'thread/sample').length, 2);

client = fakeClient([async () => { throw Object.assign(new Error('thread/sample is not implemented'), { code: -32601 }); }]);
startCodexPromptSuggestion(client, 'codex', 'th3', 'turn3', 'x');
assert.equal(await takePromptSuggestion('codex', 'th3', { timeoutMs: 1000 }), null, 'an older Codex gives no suggestion');

client = fakeClient([async () => ({ text: null })]);
startCodexPromptSuggestion(client, 'codex', 'th4', 'turn4', 'x');
assert.equal(await takePromptSuggestion('codex', 'th4', { timeoutMs: 1000 }), null, 'a tool-call sample gives none');

let release: (value: unknown) => void = () => {};
client = fakeClient([() => new Promise((resolve) => { release = resolve; })]);
startCodexPromptSuggestion(client, 'codex', 'th5', 'turn5', 'x');
await tick();
cancelPromptSuggestion('codex', 'th5');
await tick();
const cancel = client.calls.find((c) => c.method === 'thread/sample/cancel');
assert.ok(cancel, 'cancelling sends thread/sample/cancel');
assert.equal(cancel!.params.requestId, client.calls[0].id, 'with the sample request id');
release({ text: 'too late' });
await tick();
assert.equal(await takePromptSuggestion('codex', 'th5', { timeoutMs: 20 }), null, 'a cancelled sample is not shown');

client = fakeClient([async () => ({ text: 'meta text' })]);
startCodexPromptSuggestion(client, 'meta', 'th6', 'turn6', 'x');
assert.equal(client.calls.length, 0, 'Meta is out of scope');

// --- strings --------------------------------------------------------------
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
for (const [lang, messages] of Object.entries({ en, vi, fr }) as Array<[string, any]>) {
  for (const key of ['suggestionLabel', 'suggestionAccept']) {
    assert.equal(typeof messages.chat[key], 'string', `${lang} chat.${key}`);
    assert.equal(placeholders(messages.chat[key]), placeholders((en as any).chat[key]), `${lang} chat.${key} placeholders`);
  }
  assert.deepEqual(Object.keys(messages.promptSuggestions).sort(), Object.keys((en as any).promptSuggestions).sort(), `${lang} promptSuggestions keys`);
  for (const value of [...Object.values(messages.promptSuggestions), messages.chat.suggestionLabel, messages.chat.suggestionAccept] as string[]) {
    if (lang !== 'en') assert.ok(!/'/.test(value), `${lang}: typographic apostrophes only`);
  }
}

// --- setting (separate process: lib/paths reads CORTEX_DATA_DIR at import) --
const settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-prompt-suggestions-'));
try {
  execFileSync('bun', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompt-suggestions/settings-fixture.ts')], {
    env: { ...process.env, CORTEX_DATA_DIR: settingsRoot, CORTEX_PROJECT_DIR: settingsRoot },
    stdio: 'inherit',
  });
} finally {
  fs.rmSync(settingsRoot, { recursive: true, force: true });
}

console.log('verify-prompt-suggestions: ok');
