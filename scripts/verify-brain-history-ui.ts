import assert from 'node:assert/strict';
import { brainHistoryPlacement, brainTailBoundary } from '../components/perspectives/brainHistoryPlacement';
import type { BrainHistoryEvent } from '../lib/perspectives/history';
import type { ChatMessage } from '../lib/types';
const event = (sequence: number, selectedAt: number | null): BrainHistoryEvent => ({
  schemaVersion: 1, eventId: `event-${sequence}`, sequence, selectedAt,
  ref: sequence === 3 ? null : { id: 'paul-graham', revision: 1 }, displayName: sequence === 3 ? 'Normal' : 'Paul Graham', source: selectedAt === null ? 'baseline' : 'selection',
});
const messages: ChatMessage[] = [
  { role: 'user', text: 'First', timestamp: 100 },
  { role: 'assistant', text: 'Work', timestamp: 200 },
  { role: 'assistant', text: 'Final', timestamp: 400 },
  { role: 'user', text: 'Next', timestamp: 600 },
];
const events = [event(1, 300), event(2, 350), event(3, 500)];
assert.deepEqual(brainHistoryPlacement(messages, events).get(3)?.map(x => x.eventId), ['event-1', 'event-2', 'event-3']);
assert.equal(brainHistoryPlacement(messages, events).has(2), false, 'Never split active assistant work');
assert.equal(brainHistoryPlacement([], events).get(0)?.length, 3, 'Empty chat retains every switch');
assert.equal(brainHistoryPlacement(messages.slice(0, 3), events).get(3)?.length, 3, 'Pending switches sit after full active turn');
assert.equal(brainHistoryPlacement(messages, [...events, events[0]]).get(3)?.length, 3, 'Deduplicate event receipt');
assert.equal(brainHistoryPlacement(messages, [event(4, null)]).get(0)?.length, 1, 'Honest baseline belongs at full history start');
assert.equal(brainHistoryPlacement(messages, [event(4, null)], true).size, 0, 'Baseline must not attach to partial history');
assert.equal(brainHistoryPlacement(messages.slice(3), events, true).size, 0, 'Do not attach older events to wrong loaded page');
assert.equal(brainHistoryPlacement(messages, [event(5, 600)]).get(3)?.length, 1, 'Equal timestamps use stable server sequence ordering');
assert.equal(brainTailBoundary(messages.slice(0, 2)), brainTailBoundary(messages.slice(0, 3)), 'Assistant deltas do not invalidate history context');
assert.notEqual(brainTailBoundary(messages.slice(0, 3)), brainTailBoundary(messages), 'New user boundary invalidates placements');
console.log('PASS Brain history placement: active turn, multiple changes, empty, duplicate, baseline, page boundary, timestamp tie, tail delta isolation');
