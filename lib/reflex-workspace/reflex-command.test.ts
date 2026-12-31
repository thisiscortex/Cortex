import assert from 'node:assert/strict';
import test from 'node:test';

const { handleReflexCommand, parseReflexCommand } = require('../../bot/shared/reflex-command');

const fake = (level: string, workspaces: unknown[]) => {
  const sent: any[] = [];
  const request = async (input: any) => {
    if (!input.body) return { level, workspaces };
    sent.push(input.body);
    return { reply: 'We are open.' };
  };
  return { sent, request };
};

test('only a message that is the command is one', () => {
  assert.deepEqual(parseReflexCommand('/reflex'), { index: null, rest: '' });
  assert.deepEqual(parseReflexCommand('/Reflex 2 check the logs'), { index: 1, rest: 'check the logs' });
  for (const text of ['hello', 'reflexology today?', 'x'.repeat(130) + ' reflex']) assert.equal(parseReflexCommand(text), null);
  for (const text of ['Reflex á em', 'anh có bao nhiêu rèlex']) assert.equal(parseReflexCommand(text).mention, true);
});

test('the owner sends a free instruction, a stranger only the declared fields', async () => {
  const owner = fake('trusted', [{ id: 'a', name: 'Deploy' }]);
  await handleReflexCommand({ command: parseReflexCommand('/reflex 1 run tests'), phone: '14155550100', request: owner.request });
  assert.deepEqual(owner.sent, [{ channel: 'whatsapp', from: '+14155550100', workspaceId: 'a', instruction: 'run tests' }]);

  const stranger = fake('public', [{ id: 'b', name: 'Desk', fields: [{ name: 'name' }, { name: 'question' }] }]);
  const reply = await handleReflexCommand({ command: parseReflexCommand('/reflex 1 name=An; question=Open today?'), phone: '', request: stranger.request });
  assert.equal(reply, 'We are open.');
  assert.deepEqual(stranger.sent, [{ channel: 'whatsapp', from: '', workspaceId: 'b', fields: { name: 'An', question: 'Open today?' } }]);
});

test('a stranger with nothing open to them gets ordinary chat', async () => {
  assert.equal(await handleReflexCommand({ command: parseReflexCommand('/reflex'), phone: '1', request: fake('public', []).request }), null);
});

test('a mention lists for the owner and is ordinary chat for anyone else', async () => {
  const command = parseReflexCommand('how many reflexes do I have?');
  const owner = fake('trusted', [{ id: 'a', name: 'Deploy' }]);
  assert.match(await handleReflexCommand({ command, phone: '1', request: owner.request }), /1\. Deploy/);
  assert.deepEqual(owner.sent, []);
  const stranger = fake('public', [{ id: 'b', name: 'Desk', fields: [{ name: 'q' }] }]);
  assert.equal(await handleReflexCommand({ command, phone: '1', request: stranger.request }), null);
});

test('plain words run only after a yes, and only for the owner', async () => {
  const pending = new Map();
  const owner = fake('trusted', [{ id: 'a', name: 'Deploy' }]);
  const say = (text: string, level = owner) => handleReflexCommand({
    command: parseReflexCommand(text, pending.has('c')), phone: '1', request: level.request, contact: 'c', text, pending,
  });
  assert.match(await say('chạy reflex 1 kiểm tra file chưa commit'), /kiểm tra file chưa commit.*ok/);
  assert.deepEqual(owner.sent, []);
  assert.match(await say('ok em'), /đang chạy/);
  assert.equal((owner.sent[0] as { instruction: string }).instruction, 'kiểm tra file chưa commit');
  assert.equal(parseReflexCommand('ok', pending.has('c')), null, 'one yes runs once');
  await say('run the reflex');
  assert.equal(owner.sent.length, 1);
  const stranger = fake('public', [{ id: 'b', name: 'Desk', fields: [] }]);
  assert.equal(await say('run reflex 1 now', stranger), null);
});

test('only a real request is handled, other talk about Reflex stays chat', () => {
  for (const text of ['anh có bao nhiêu reflex', 'Reflex á em', 'what reflexes do I have?', 'list reflex', 'có reflex nào không']) {
    assert.equal(parseReflexCommand(text)?.run, false, text);
  }
  for (const text of ['chạy reflex giúp anh', 'run the reflex please', 'bật reflex 1 lên']) assert.equal(parseReflexCommand(text)?.run, true, text);
  for (const text of ['reflex hoạt động thế nào', 'cái reflex này hay đó', 'reflex chạy chưa vậy', 'cách tạo trigger trên reflex là gì', 'how does reflex run?']) {
    assert.equal(parseReflexCommand(text), null, text);
  }
});

test('naming, negation, batches and an unreachable Cortex', async () => {
  const { handleReflexCommand: handle, parseReflexBatch, parseReflexCommand: parse } = require('../../bot/shared/reflex-command');
  assert.equal(parse('đừng chạy reflex 1 nhé'), null);
  assert.equal(parse('hôm qua anh chạy reflex 2 rồi'), null);
  assert.equal(parse('chạy reflex 1 để xem tại sao không build được').run, true);
  assert.equal(parseReflexBatch(['chào em', 'chạy reflex 1', 'kiểm tra git']).rest, 'kiểm tra git');
  assert.equal(parseReflexBatch(['ok', 'khoan đã'], true), null);
  const pending = new Map();
  const request = async () => ({ level: 'trusted', workspaces: [{ id: '1', name: 'check' }, { id: '2', name: 'check btc' }] });
  const reply = await handle({ command: parse('chạy reflex check btc và báo giá'), phone: '14155550123', request, contact: 'c', text: 'chạy reflex check btc và báo giá', pending });
  assert.match(reply, /check btc/);
  assert.equal(pending.get('c').id, '2');
  assert.equal(pending.get('c').instruction, 'báo giá');
  const down = async () => { throw new TypeError('fetch failed'); };
  assert.match(await handle({ command: parse('/reflex 1'), phone: '14155550123', request: down }), /nothing was run/);
});
