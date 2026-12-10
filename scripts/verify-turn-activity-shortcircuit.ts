import assert from 'node:assert/strict';
import type { ChatMessage } from '../lib/types';
import {
  assistantTurnActivity,
  finalAssistantContentIndex,
  hasAssistantTurnActivity,
  shouldCollapseAssistantTurn,
} from '../components/chat/composites/TurnActivityDisclosure';

/**
 * `shouldCollapseAssistantTurn` used to build the whole activity timeline just
 * to test that it was non-empty. It now short-circuits. This verifier keeps the
 * previous question — `assistantTurnActivity(...).entries.length > 0` — as the
 * oracle and asserts the two agree on every branch that can push an entry.
 */
function previous(messages: ChatMessage[], finalMessageIndex: number): boolean {
  return assistantTurnActivity(messages, finalMessageIndex).entries.length > 0;
}

const row = (over: Partial<ChatMessage>): ChatMessage => ({ role: 'assistant', text: '', ...over } as ChatMessage);

const cases: readonly { readonly name: string; readonly messages: ChatMessage[] }[] = [
  { name: 'empty turn', messages: [] },
  { name: 'single silent row', messages: [row({})] },
  { name: 'only the final answer', messages: [row({ text: 'done' })] },
  { name: 'progress then final answer', messages: [row({ text: 'working' }), row({ text: 'done' })] },
  { name: 'final answer marked progress', messages: [row({ text: 'done', phase: 'progress' as ChatMessage['phase'] })] },
  { name: 'reasoning only', messages: [row({ thinking: 'thought' })] },
  { name: 'whitespace reasoning only', messages: [row({ thinking: '   ' })] },
  { name: 'whitespace text only', messages: [row({ text: '   ' })] },
  { name: 'one ordinary tool', messages: [row({ toolUses: [{ name: 'Bash', input: { command: 'ls' } }] as ChatMessage['toolUses'] })] },
  {
    name: 'only a question tool',
    messages: [row({ toolUses: [{ name: 'AskUserQuestion', input: { questions: [{ question: 'q', header: 'h', options: [{ label: 'a', description: 'd' }, { label: 'b', description: 'd' }], multiSelect: false }] } }] as ChatMessage['toolUses'] })],
  },
  {
    name: 'question tool with unparseable input still counts',
    messages: [row({ toolUses: [{ name: 'AskUserQuestion', input: { nope: true } }] as ChatMessage['toolUses'] })],
  },
  { name: 'images on the final row without tools', messages: [row({ images: [{ name: 'a.png', url: 'data:image/png;base64,AA' }] as ChatMessage['images'] })] },
  {
    name: 'images on the final row with tools',
    messages: [row({ images: [{ name: 'a.png', url: 'data:image/png;base64,AA' }] as ChatMessage['images'], toolUses: [{ name: 'Bash', input: {} }] as ChatMessage['toolUses'] })],
  },
  {
    name: 'images on an earlier row',
    messages: [row({ images: [{ name: 'a.png', url: 'data:image/png;base64,AA' }] as ChatMessage['images'] }), row({ text: 'done' })],
  },
  { name: 'scheduled turn', messages: [row({ text: 'done', schedule: { id: 's' } as unknown as ChatMessage['schedule'] })] },
  {
    name: 'long tool-heavy turn',
    messages: [
      ...Array.from({ length: 200 }, (_, i) => row({ toolUses: [{ name: 'Bash', input: { command: `step ${i}` } }] as ChatMessage['toolUses'] })),
      row({ text: 'done' }),
    ],
  },
];

let checked = 0;
for (const testCase of cases) {
  const finalMessageIndex = finalAssistantContentIndex(testCase.messages);
  assert.equal(
    hasAssistantTurnActivity(testCase.messages, finalMessageIndex),
    previous(testCase.messages, finalMessageIndex),
    `activity presence changed for: ${testCase.name}`,
  );
  // Every prefix of a turn is also a turn the renderer can be showing mid-load.
  for (let length = 0; length <= testCase.messages.length; length += 1) {
    const prefix = testCase.messages.slice(0, length);
    const index = finalAssistantContentIndex(prefix);
    assert.equal(
      hasAssistantTurnActivity(prefix, index),
      previous(prefix, index),
      `activity presence changed for prefix ${length} of: ${testCase.name}`,
    );
    checked += 1;
  }
  // The collapse decision itself, which is what the renderer calls.
  const expectedCollapse = testCase.messages.some((m) => m.schedule)
    ? false
    : previous(testCase.messages, finalMessageIndex);
  assert.equal(shouldCollapseAssistantTurn(testCase.messages), expectedCollapse,
    `collapse decision changed for: ${testCase.name}`);
  checked += 1;
}

console.log(`Assistant turn activity short-circuit verified on ${checked} cases.`);
