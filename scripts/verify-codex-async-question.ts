import assert from 'node:assert/strict';
import { parseAskUserQuestions } from '../lib/ask-user-question';
import { isCodexAsyncQuestionInput } from '../lib/codex-async-question';
import {
  codexAsyncQuestionFromArguments,
  codexAsyncQuestionPresentation,
  normalizeCodexTranscriptLines,
} from '../lib/session-transcripts/codex-parser';
import {
  findPendingQuestion,
  hidesMessagesAfterQuestion,
  isPendingQuestionVisible,
} from '../components/chat/pendingQuestion';
import type { ChatMessage } from '../lib/types';

const choice = codexAsyncQuestionPresentation([{ title: 'A or B?', options: ['A', ' ', 'B'] }]);
assert.equal(choice?.kind, 'question');
if (choice?.kind !== 'question') throw new Error('unreachable');
assert.deepEqual(parseAskUserQuestions(choice.input)?.[0].options.map((option) => option.label), ['A', 'B']);
assert.equal(isCodexAsyncQuestionInput(choice.input), true);

// One question without choices must stay readable rather than vanish from a card.
const mixed = codexAsyncQuestionPresentation([{ title: 'Pick', options: ['X'] }, { title: 'Why?', options: null }]);
assert.deepEqual(mixed, { kind: 'text', text: 'Pick\n- X\n\nWhy?' });
for (const invalid of [null, [], [{}], [{ title: ' ' }], 'x']) {
  assert.equal(codexAsyncQuestionPresentation(invalid), null);
}
assert.equal(codexAsyncQuestionFromArguments('{not json'), null);
assert.equal(codexAsyncQuestionFromArguments('{"questions":[{"title":"Q","options":["A"]}]}')?.kind, 'question');

const rolloutRow = (name: string, args: string) => JSON.stringify({
  timestamp: '2026-11-05T12:00:00.000Z',
  type: 'response_item',
  payload: { type: 'function_call', name, arguments: args, call_id: 'call_1' },
});
const normalized = normalizeCodexTranscriptLines([
  rolloutRow('request_user_input_async', '{"questions":[{"title":"A or B?","options":["A","B"]}]}'),
  rolloutRow('request_user_input_async', '{"questions":[{"title":"Why?"}]}'),
  rolloutRow('request_user_input_async', '{broken'),
]).messages;
assert.equal(normalized[0].toolUses?.[0].name, 'AskUserQuestion');
assert.equal(isCodexAsyncQuestionInput(normalized[0].toolUses?.[0].input), true);
assert.equal(normalized[1].text, 'Why?');
assert.equal(normalized[2].toolUses?.[0].name, 'request_user_input_async', 'malformed input stays an opaque tool');

const user: ChatMessage = { role: 'user', text: 'go' };
const asked: ChatMessage = { role: 'assistant', text: '', toolUses: [{ name: 'AskUserQuestion', input: choice.input }] };
const blocking: ChatMessage = {
  role: 'assistant', text: '', toolUses: [{ name: 'AskUserQuestion', input: { questions: choice.input.questions } }],
};
const later: ChatMessage = { role: 'assistant', text: 'still working' };

const pendingAsync = findPendingQuestion([user, asked, later]);
assert.equal(pendingAsync?.async, true);
assert.equal(findPendingQuestion([user, asked, user]), null, 'a user message answers the question');
assert.equal(findPendingQuestion([user, blocking])?.async, false);
assert.equal(hidesMessagesAfterQuestion(asked), false, 'async work after asking stays visible');
assert.equal(hidesMessagesAfterQuestion(blocking), true, 'blocking question behavior is unchanged');

const visible = (pending: ReturnType<typeof findPendingQuestion>, transcriptResponding: boolean, canSteer: boolean, dismissedSignature: string | null = null) =>
  isPendingQuestionVisible({ pending, dismissedSignature, transcriptResponding, canSteer });
assert.equal(visible(pendingAsync, true, true), true, 'async question opens during the running turn');
assert.equal(visible(pendingAsync, true, false), false, 'no card when the answer cannot reach the turn');
assert.equal(visible(pendingAsync, false, false), true, 'a finished turn takes the answer as the next message');
assert.equal(visible(pendingAsync, true, true, pendingAsync?.signature), false);
assert.equal(visible(findPendingQuestion([user, blocking]), true, true), false, 'blocking question still waits');
assert.equal(visible(null, false, true), false);

console.log('Codex async question verifier passed.');
