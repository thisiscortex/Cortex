import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatedVoiceSummary, voiceContextSource } from './startup-memory';
import { compactRealtimeSpeechSessionContext, compactRealtimeSessionRecall } from '../realtime-executor-session';

test('source excludes reasoning and active/partial turns; revisions catch corrections', () => {
  const source = voiceContextSource({ title: 'Lantern', messages: [
    { role: 'user', text: 'Use amber, not red. Refresh every 23 seconds.' },
    { role: 'assistant', text: 'Private reasoning', phase: 'commentary' },
    { role: 'assistant', text: 'Amber, 23 seconds.', phase: 'final_answer' },
  ] });
  assert.equal(source.rows.length, 2);
  assert.equal(source.rows.some(r => r.text.includes('Private')), false);
  assert.equal(voiceContextSource({ title: '', activeTurn: true, messages: [] }).revision, '');
  const revised = voiceContextSource({ title: '', messages: [{ role: 'user', text: 'Actually use 47 seconds.' }] });
  assert.notEqual(revised.revision, source.revision);
  assert.ok(validatedVoiceSummary({ facts: [{ kind: 'decision', text: 'Amber, not red; 23 seconds.', sources: [0] }] }, source).includes('23 seconds'));
  assert.equal(validatedVoiceSummary({ facts: [{ kind: 'decision', text: 'Forged source.', sources: [100] }] }, source), '');
});

test('an older matching passage survives newer long messages and prefix truncation', () => {
  const packet = compactRealtimeSessionRecall({ title: 'Recall', messages: [
    { role: 'assistant', text: `${'Unrelated introduction. '.repeat(150)}The obelisk-limit is 47, not 17.` },
    ...Array.from({ length: 24 }, (_, n) => ({ role: n % 2 ? 'assistant' as const : 'user' as const, text: `Recent ${n}: ${'ordinary unrelated discussion '.repeat(100)}` })),
  ] }, 'obelisk-limit');
  assert.ok(packet.includes('47, not 17'));
  assert.ok(packet.length <= 10000);
  assert.ok(packet.includes('may omit messages'));
});

test('cold startup includes early goal; warm summary and recent correction fit total cap', () => {
  const conversation = { title: 'Lantern', messages: [
    { role: 'user' as const, text: 'The project is Lantern, amber theme.' },
    ...Array.from({ length: 24 }, (_, n) => ({ role: n % 2 ? 'assistant' as const : 'user' as const, text: `Discussion ${n}. ${'detail '.repeat(300)}` })),
    { role: 'user' as const, text: 'Correction: refresh every 47 seconds.' },
  ] };
  for (const summary of ['', JSON.stringify({ facts: [{ text: 'Lantern, amber theme.' }] })]) {
    const packet = compactRealtimeSpeechSessionContext(conversation, summary);
    assert.ok(packet.reduce((sum, item) => sum + item.text.length, 0) <= 8000);
    assert.ok(packet.map(item => item.text).join('\n').includes('Lantern'));
    assert.ok(packet.map(item => item.text).join('\n').includes('47 seconds'));
  }
});

test('cold startup spends spare space on an older correction instead of keeping only the old decision', () => {
  const messages = [
    { role: 'user' as const, text: 'Lantern uses amber; the interval changed from 17 to 23 seconds.' },
    { role: 'assistant' as const, text: 'Amber, 23 seconds.', phase: 'final_answer' as const },
    { role: 'user' as const, text: 'Correction: the final refresh interval is 47 seconds, superseding 23.' },
    { role: 'assistant' as const, text: 'Confirmed, 47 seconds.', phase: 'final_answer' as const },
    ...Array.from({ length: 16 }, (_, n) => ({ role: n % 2 ? 'assistant' as const : 'user' as const,
      text: 'Unrelated later file task ' + n, ...(n % 2 ? { phase: 'final_answer' as const } : {}) })),
  ];
  const packet = compactRealtimeSpeechSessionContext({ title: 'Lantern', messages });
  assert.ok(packet.some(row => row.text.includes('47 seconds, superseding 23')));
  assert.ok(packet.length <= 9);
  assert.ok(packet.reduce((sum, row) => sum + row.text.length, 0) <= 8000);
  const quoted = compactRealtimeSpeechSessionContext({ title: 'Escaped rows', messages: messages.map(row => ({ ...row, text: row.text + '"\\'.repeat(1500) })) });
  assert.ok(quoted.reduce((sum, row) => sum + row.text.length, 0) <= 8000, 'JSON escaping is part of the budget');
});

test('cross-language recall retains an older correction when spare byte budget exists', () => {
  const messages = [
    { role: 'user' as const, text: 'The Lantern refresh interval was 17, then 23 seconds.' },
    { role: 'user' as const, text: 'Correction: final refresh interval is 47 seconds, superseding 23.' },
    { role: 'assistant' as const, text: 'Confirmed: 47 seconds.', phase: 'final_answer' as const },
    ...Array.from({ length: 30 }, (_, n) => ({ role: n % 2 ? 'assistant' as const : 'user' as const,
      text: 'Unrelated file task ' + n, ...(n % 2 ? { phase: 'final_answer' as const } : {}) })),
  ];
  const packet = compactRealtimeSessionRecall({ title: 'Lantern', messages }, 'Do I still have seventeen seconds left?');
  assert.ok(packet.includes('47 seconds, superseding 23'));
  assert.ok(packet.indexOf('was 17') < packet.indexOf('is 47'));
  assert.ok(packet.length <= 10000);
});
