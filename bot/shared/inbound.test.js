'use strict';
const assert = require('node:assert/strict');
const { execFileSync, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { createInboundGuard, createDirectInbox } = require('./inbound');
const { createCompanyMessageHandler } = require('../accountant/handler');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-inbound-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('100 direct messages, concurrent duplicates, replay, restart and separate account/chat', async (t) => {
  const root = workspace(t);
  const calls = [],
    events = [];
  function worker(account) {
    const guard = createInboundGuard({ root, account, logEvent: (e, data) => events.push([e, data]) });
    return createDirectInbox({
      guard,
      delayMs: 0,
      answerBatch: async (_, items) => {
        items.forEach((i) => i.ticket.seal());
        calls.push(items.map((i) => i.body));
        await tick();
      },
    });
  }
  const replay = (inbox) => {
    for (let i = 0; i < 100; i++) {
      for (const id of [
        { id: 'id_' + i },
        { _serialized: 'false_123@c.us_id_' + i },
        { $1: 'false_123@c.us_id_' + i },
      ]) {
        inbox.push('123', { message: { from: '123@c.us', id }, body: 'identical' });
      }
    }
  };
  const one = worker('a');
  replay(one);
  replay(worker('a'));
  await tick();
  await tick();
  replay(one);
  replay(worker('a'));
  await tick();
  assert.equal(calls.length, 100);
  assert.equal(events.filter(([k]) => k === 'inbound_duplicate').length, 1100);
  assert.equal(events.filter(([k]) => k === 'inbound_finished').length, 100);
  for (const [name, data] of events)
    if (name.startsWith('inbound_')) {
      assert.match(data.messageKey, /^mid-[a-f0-9]+$/);
      assert.equal(data.body, undefined);
    }
  worker('b').push('123', { message: { from: '123@c.us', id: 'id_0' }, body: 'identical' });
  one.push('456', { message: { from: '456@c.us', id: 'id_0' }, body: 'identical' });
  await tick();
  assert.equal(calls.length, 102);
});

test('DM batch keeps order and identical text under different IDs; queued restart is safe', async (t) => {
  const root = workspace(t),
    batches = [];
  const make = () =>
    createDirectInbox({
      guard: createInboundGuard({ root }),
      delayMs: 60000,
      async answerBatch(_, items) {
        batches.push(items.map((i) => i.body));
      },
    });
  const old = make(),
    current = make();
  const item = (id, body) => ({ message: { id, from: 'chat' }, body });
  old.push('x', item('1', 'ok'));
  for (const id of ['1', '2', '2', '1']) current.push('x', item(id, 'ok'));
  current.push('x', item(undefined, 'missing'));
  current.push('x', item(undefined, 'missing'));
  current.flush('x');
  old.flush('x');
  await tick();
  assert.deepEqual(batches, [['ok', 'ok']]);
});

test('separate Node processes can only acquire one claim', async (t) => {
  const root = workspace(t);
  const child = `const g=require('./inbound').createInboundGuard({root:process.argv[1]});
    const ticket=g.reserve({id:'msg'},'chat','direct');
    if(ticket?.begin()){ticket.seal();console.log('acquired');ticket.finish('sent')}`;
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      promisify(execFile)(process.execPath, ['-e', child, root], { cwd: __dirname }),
    ),
  );
  assert.equal(results.filter((r) => r.stdout.includes('acquired')).length, 1);
});

test('recover a dead preflight owner, retain uncertain results, retry explicit preflight errors', (t) => {
  const root = workspace(t);
  const child = `const g=require('./inbound').createInboundGuard({root:process.argv[1]});
    for(const id of ['before','after']){const ticket=g.reserve({id},'chat','direct');ticket.begin();if(id==='after')ticket.seal()}`;
  execFileSync(process.execPath, ['-e', child, root], { cwd: __dirname });
  const reserve = (id) => createInboundGuard({ root }).reserve({ id }, 'chat', 'direct');
  assert.equal(reserve('after'), null);
  const first = reserve('before');
  assert.ok(first.begin());
  first.finish('failed');
  const retry = reserve('before');
  assert.ok(retry.begin());
  retry.seal();
  retry.finish('failed');
  assert.equal(reserve('before'), null);
});

test('storage failures do not bypass the claim', (t) => {
  const root = workspace(t),
    events = [];
  fs.writeFileSync(path.join(root, '.inbound-v1'), 'unavailable');
  const guard = createInboundGuard({ root, logEvent: (e) => events.push(e) });
  const ticket = guard.reserve({ id: 'id' }, 'chat', 'direct');
  assert.equal(ticket.begin(), false);
  ticket.finish('failed');
  assert.deepEqual(events, ['inbound_storage_error']);
});

test('100 distinct receipts and repeated events produce one download, turn, send, row and sync each', async (t) => {
  const workdir = workspace(t);
  const company = {
    workdir,
    slug: 'demo',
    groupId: '111@g.us',
    employeeSet: new Set(),
    ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'),
    receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor\n');
  const stats = { downloads: 0, turns: 0, sends: 0, syncs: 0 };
  const worker = () =>
    createCompanyMessageHandler({
      loadSettings: () => ({}),
      async askCompanyEngine(_, prompt) {
        stats.turns++;
        const file = prompt.match(/receipts\/inbox\/[^\]]+/)[0];
        fs.appendFileSync(company.ledgerPath, file.replace('/inbox/', '/recorded/') + ',Demo\n');
        return 'Done';
      },
      async syncRecordedReceipt() {
        stats.syncs++;
      },
    }).handleCompanyMessage;
  const send = (handler, id, bytes = id, body = 'record') =>
    handler(
      company,
      {},
      {
        id: { id: String(id) },
        timestamp: 1780000000,
        author: '123@c.us',
        body,
        hasMedia: true,
        getContact: async () => ({}),
        reply: async () => {
          stats.sends++;
          if (id === 1) throw Error('lost ack');
        },
        downloadMedia: async () => {
          stats.downloads++;
          return { mimetype: 'application/pdf', data: Buffer.from('%PDF-' + bytes).toString('base64') };
        },
      },
    );
  const handler = worker();
  for (let id = 0; id < 100; id++) {
    await Promise.all([send(handler, id), send(handler, id)]);
    await send(handler, id);
  }
  const restart = worker();
  for (let id = 0; id < 100; id++) await send(restart, id);
  assert.deepEqual(stats, { downloads: 100, turns: 100, sends: 100, syncs: 100 });
  await send(restart, 101, 0, 'record it again');
  await send(restart, 102, 0, '');
  assert.equal(stats.turns, 102);
  await send(restart, 103, 0, 'What was the total?');
  await send(restart, 103, 'resized', 'changed caption');
  assert.deepEqual(stats, { downloads: 103, turns: 103, sends: 103, syncs: 103 });
  assert.equal(fs.readdirSync(company.receiptsRecordedDir).length, 103);
  assert.equal(fs.readdirSync(company.receiptsInboxDir).length, 0);
  assert.equal(fs.readFileSync(company.ledgerPath, 'utf8').trim().split('\n').length, 104);
});

test('the actual worker never sends a fallback after a lost WhatsApp acknowledgement', (t) => {
  const root = workspace(t);
  const cwd = path.resolve(__dirname, '../..');
  fs.writeFileSync(
    path.join(root, 'settings.json'),
    JSON.stringify({ defaultProvider: 'codex', autoReplyProviders: { codex: true } }),
  );
  // Run the real client listener and settings reader in an isolated worker.
  // No browser, provider calls, linked accounts or outbound network.
  const program = `
    const assert = require('node:assert/strict');
    require('./bot/shared/chrome-health').ensureChromeReady = async () => {};
    require('./bot/shared/login-page').watchLoginPage = () => ({ stop() {} });
    let turns=0;
    require('./bot/shared/engine').createEngine = () => ({
      writeAgentsMd(){},
      async askEngine(_,name,body) {
        turns++;
        if(body==='engine-error') throw Error('provider unavailable');
        return 'response';
      },
    });
    const Client = require('whatsapp-web.js').Client;
    Client.prototype.initialize = async function() {
      try {
        const listener = this.listeners('message')[0];
        const sent=[];
        const receive = body => listener({
          from:'999@c.us',body,id:{id:body},getContact:async()=>({}),
          reply:async text=>{sent.push(text); if(body==='lost-ack') throw Error('uncertain')},
        });
        for(const body of ['lost-ack','engine-error']) {
          await Promise.all([receive(body),receive(body)]);
          await new Promise(r=>setImmediate(r));
          await receive(body);
        }
        assert.equal(turns,2);
        assert.deepEqual(sent,['response','Sorry, I could not process your message right now.']);
        console.log('verified');
      } catch (error) { console.error(error);process.exitCode=1; }
    };
    require('./bot/index');
  `;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('CORTEX_')));
  const result = execFileSync(process.execPath, ['-e', program], {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...env, CORTEX_PROJECT_DIR: root, CORTEX_AUTOREPLY_BATCH_MS: '0' },
  });
  assert.match(result, /verified/);
  const log = fs
    .readFileSync(path.join(root, 'bot.log'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(log.filter((e) => e.event === 'inbound_duplicate').length, 4);
  assert.equal(log.filter((e) => e.outcome === 'send_unknown').length, 1);
  assert.equal(log.filter((e) => e.outcome === 'fallback').length, 1);
});

test('retry after preflight reuses the existing inbox file; a lost reply cannot re-run the engine', async (t) => {
  const workdir = workspace(t);
  const company = {
    workdir,
    slug: 'demo',
    groupId: '1@g.us',
    employeeSet: new Set(),
    ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'),
    receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
  };
  let fail = true,
    turns = 0,
    replies = 0;
  const handler = createCompanyMessageHandler({
    loadSettings() {
      if (fail) throw Error('preflight');
      return {};
    },
    async askCompanyEngine(_, prompt) {
      turns++;
      assert.match(prompt, /Previously submitted/);
      return 'Done';
    },
  }).handleCompanyMessage;
  const send = () =>
    handler(
      company,
      {},
      {
        id: { id: 'retry' },
        timestamp: 1780000000,
        author: '123@c.us',
        getContact: async () => ({}),
        hasMedia: true,
        downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from('example').toString('base64') }),
        reply: async () => {
          replies++;
          throw Error('lost ack');
        },
      },
    );
  await assert.rejects(send(), /preflight/);
  fail = false;
  await send();
  await send();
  assert.equal(fs.readdirSync(company.receiptsInboxDir).length, 1);
  assert.deepEqual([turns, replies], [1, 1]);
});

test('an uncertain bill syncs immediately and its correction resyncs the same receipt once', async (t) => {
  const workdir = workspace(t);
  const company = {
    workdir,
    slug: 'demo',
    groupId: '111@g.us',
    employeeSet: new Set(),
    ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'),
    receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor,status\n');
  const synced = [];
  let turns = 0;
  const worker = () => createCompanyMessageHandler({
    loadSettings: () => ({}),
    async askCompanyEngine(_, prompt) {
      turns++;
      if (turns === 1) {
        const file = prompt.match(/receipts\/inbox\/[^\]]+/)[0];
        fs.appendFileSync(company.ledgerPath, file.replace('/inbox/', '/recorded/') + ',Demo,needs_review\n');
        return 'Recorded. Uncertain field: payment method.';
      }
      const ledger = fs.readFileSync(company.ledgerPath, 'utf8');
      fs.writeFileSync(company.ledgerPath, ledger.replace('needs_review', 'recorded'));
      return 'Updated the existing bill.';
    },
    async syncRecordedReceipt(_, item) {
      synced.push(item.recordedFile);
    },
  }).handleCompanyMessage;
  let handle = worker();
  const send = id => handle(company, {}, {
    id: { id: String(id) }, timestamp: 1780000000, author: '123@c.us',
    body: id === 1 ? 'record' : 'Cash', hasMedia: id === 1,
    getContact: async () => ({}), reply: async () => {},
    downloadMedia: async () => ({ mimetype: 'application/pdf', data: Buffer.from('%PDF-test').toString('base64') }),
  });
  await Promise.all([send(1), send(1)]);
  assert.equal(synced.length, 1);
  await Promise.all([send(2), send(2)]);
  handle = worker();
  await send(2);
  assert.equal(turns, 2);
  assert.equal(synced.length, 2);
  assert.equal(synced[0],synced[1]);
  assert.equal(fs.readFileSync(company.ledgerPath, 'utf8'), 'receipt_file,vendor,status\n' + synced[0] + ',Demo,recorded\n');
});

test('Accountant requires a stanza ID and normalizes participant aliases before download', async (t) => {
  const workdir = workspace(t);
  const company = { workdir, slug: 'demo', groupId: '111@g.us', employeeSet: new Set(),
    ledgerPath: path.join(workdir, 'ledger.csv'), receiptsInboxDir: path.join(workdir, 'receipts/inbox'),
    receiptsRecordedDir: path.join(workdir, 'receipts/recorded') };
  const events = [];
  let downloads = 0, turns = 0, sends = 0;
  const worker = () => createCompanyMessageHandler({
    loadSettings: () => ({}),
    logEvent: event => events.push(event),
    async askCompanyEngine() { turns++; return 'Done'; },
  }).handleCompanyMessage;
  const send = (handler, id, data, rawId) => handler(company, {}, {
    id, _data: { id: rawId }, timestamp: 1780000000, author: '123@c.us', body: data, hasMedia: true,
    getContact: async () => ({}), reply: async () => { sends++; },
    downloadMedia: async () => {
      downloads++;
      return { mimetype: 'image/jpeg', data: Buffer.from(data).toString('base64') };
    },
  });
  const handle = worker();
  await send(handle, undefined, 'no ID');
  await send(handle, { id: '  ' }, 'empty ID');
  assert.equal(events.filter(e => e === 'inbound_missing_id').length, 2);
  assert.equal(downloads, 0);
  await Promise.all([
    send(handle, { id: 'Ab_1' }, 'preview'),
    send(handle, { $1: 'false_111@g.us_Ab_1_123@lid' }, 'full size'),
  ]);
  await send(worker(), undefined, 'resized', { _serialized: 'false_111@g.us_Ab_1_123@c.us' });
  assert.deepEqual([downloads, turns, sends], [1, 1, 1]);
  await send(handle, { id: 'ab_1' }, 'preview');
  assert.deepEqual([downloads, turns, sends], [2, 2, 2]);
  assert.equal(events.filter(e => e === 'inbound_duplicate').length, 2);
});

test('trace correlates each delivery before claims, without raw WhatsApp addresses or media secrets', (t) => {
  const { captureDelivery, jpegDimensions } = require('./message-trace');
  const events = [];
  const guard = createInboundGuard({root:workspace(t), logEvent:(event, data)=>events.push({event,...data})});
  const message = {
    id: { id:'One', _serialized:'false_111@g.us_One_222@lid', $1:'false_111@g.us_One_333@c.us' },
    hasMedia:true, timestamp:1798202330, body:'PRIVATE', author:'222@lid',
    _data: { id:{id:'One'}, size:66510, mediaKey:'PRIVATE', directPath:'PRIVATE', caption:'PRIVATE' },
  };
  const trace = captureDelivery(message);
  const first = guard.reserve(message,'111@g.us','accountant',trace);
  assert.equal(guard.reserve(message,'111@g.us','accountant'),null);
  assert.ok(first.begin());
  first.seal();
  first.finish('sent');
  assert.deepEqual(events.map(e=>e.event),['accountant_inbound','accountant_inbound','inbound_duplicate','inbound_claimed','inbound_finished']);
  const [a,b,duplicate,claim,finish] = events;
  assert.equal(a.deliveryId,trace.deliveryId);
  assert.notEqual(a.deliveryId,b.deliveryId);
  assert.equal(b.deliveryId,duplicate.deliveryId);
  assert.equal(a.deliveryId,claim.deliveryId);
  assert.equal(a.deliveryId,finish.deliveryId);
  assert.equal(a.waTimestamp,1798202330);
  assert.equal(a.mediaBytes,66510);
  for(const field of ['idKey','serializedKey','alternateKey','rawKey']) assert.equal(a[field],a.messageKey);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE|@lid|@c\.us|@g\.us|mediaKey|directPath/);
  const follow = guard.reserve({id:'Two',_data:{parentMsgId:message.id}},'111@g.us','accountant');
  assert.ok(follow);
  assert.equal(events.at(-1).parentKey,a.messageKey);
  assert.notEqual(follow.key,a.messageKey);
  follow.finish('failed');
  const jpeg = Buffer.from('ffd8ffe000040000ffc0000b08063f038301011100','hex');
  assert.deepEqual(jpegDimensions(jpeg),{width:899,height:1599});
  for(let i=0;i<jpeg.length;i++)assert.deepEqual(jpegDimensions(jpeg.subarray(0,i)),{});
});

test('an HD copy and its parent are one delivery; album pictures stay separate', (t) => {
  const events = [];
  const guard = createInboundGuard({ root: workspace(t), logEvent: (e, data) => events.push([e, data]) });
  const message = (id, raw = {}) => ({ id: { id }, _data: raw });
  const link = (associationType, parent) => ({ associationType, parentMsgKey: { _serialized: 'false_1@g.us_' + parent + '_2@lid' } });
  const take = (m) => {
    const ticket = guard.reserve(m, '1@g.us', 'accountant');
    if (ticket) ticket.begin();
    return !!ticket;
  };
  assert.equal(take(message('PARENT')), true);
  assert.equal(take(message('CHILD', link('HD_IMAGE_DUAL_UPLOAD', 'PARENT'))), false);
  // Either order: the child alone is still handled, once.
  assert.equal(take(message('CHILD2', link('HD_IMAGE_DUAL_UPLOAD', 'PARENT2'))), true);
  assert.equal(take(message('PARENT2')), false);
  assert.equal(take(message('ALBUM1', link('MEDIA_ALBUM', 'ALBUM'))), true);
  assert.equal(take(message('ALBUM2', link('MEDIA_ALBUM', 'ALBUM'))), true);
  assert.ok(events.some(([e, data]) => e === 'inbound_duplicate' && data.dualUpload === true));
});
