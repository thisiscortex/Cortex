#!/usr/bin/env node
// Local only. No WhatsApp or Google calls. Exported skills can contain private company data.
'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { createInterface } = require('node:readline');
const args = process.argv.slice(2);
const join = path.join,
  exists = fs.existsSync;
const usage =
  'node wa-accountant.cjs [check | list | export T1 [active|draft|version]] [--root DATA_DIR] [--at YYYY-MM-DDTHH:mm:ss+07:00]';
function read(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
function dirs(dir) {
  return exists(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((x) => x.isDirectory())
        .map((x) => x.name)
        .sort()
    : [];
}
function alias(prefix) {
  const values = new Map();
  return (v) => {
    if (!v) return '-';
    if (!values.has(v)) values.set(v, prefix + (values.size + 1));
    return values.get(v);
  };
}
const delivery = alias('D'),
  worker = alias('W'),
  mid = alias('M'),
  group = alias('G'),
  sender = alias('S'),
  body = alias('B'),
  reply = alias('R'),
  file = alias('F');
const safeEvents = new Set(
  'accountant_inbound inbound_claimed inbound_duplicate inbound_finished inbound_retryable inbound_missing_id inbound_storage_error company_message receipt_saved receipt_recorded receipt_duplicate receipt_reference_missing reply_sent mention_fallback_reply_sent receipt_confirmation_acknowledged reply_failed no_reply receipt_drive_sync_completed receipt_drive_sync_failed receipt_drive_sync_retry reminder_sent company_engine_failed account_code_retry account_code_missing'.split(
    ' ',
  ),
);
const sends = new Set(['reply_sent', 'mention_fallback_reply_sent', 'receipt_confirmation_acknowledged']);
async function main() {
  const at = args.indexOf('--at');
  const center = at < 0 ? null : Date.parse(args.splice(at, 2)[1]);
  if (center !== null && !Number.isFinite(center)) throw Error(usage);
  const idx = args.indexOf('--root');
  if (idx >= 0 && !args[idx + 1]) throw Error(usage);
  const root = path.resolve(
    idx >= 0 ? args.splice(idx, 2)[1] : process.env.CORTEX_DATA_DIR || join(os.homedir(), '.cortex-ai-sessions'),
  );
  const [cmd = 'check', which, version = 'active'] = args;
  if (!['list', 'check', 'export'].includes(cmd) || args.length > (cmd === 'export' ? 3 : 1)) throw Error(usage);
  if (!exists(root)) throw Error('Cortex data directory missing. Use --root DATA_DIR');
  const registry = join(root, 'whatsapp-accounts.json');
  const accounts = exists(registry) ? read(registry).accounts || [] : [];
  const extra = join(root, 'whatsapp-accounts'),
    templates = [],
    events = [],
    sockets = [],
    keys = new Map();
  const ids = ['legacy-default', ...dirs(extra).filter((x) => /^wa_[0-9a-f]{24}$/.test(x))];
  if (cmd === 'check')
    console.log(
      'Inbound module on disk:',
      exists(join(root, 'bot', 'shared', 'inbound.js')),
      'Trace module on disk:',
      exists(join(root, 'bot', 'shared', 'message-trace.js')),
    );
  for (const [i, id] of ids.entries()) {
    const a = 'A' + (i + 1),
      legacy = i === 0,
      run = join(legacy ? root : join(extra, id), 'whatsapp-autoreply');
    const log = join(legacy ? root : run, 'bot.log'),
      tdir = join(run, 'config', 'templates');
    const acc = accounts.find((x) => x.id === id);
    let bad = 0,
      seen = 0;
    if (cmd === 'check' && exists(log)) {
      for await (const line of createInterface({ input: fs.createReadStream(log), crlfDelay: Infinity })) {
        if (!line.trim()) continue;
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          bad++;
          continue;
        }
        if (
          !e ||
          !safeEvents.has(e.event) ||
          !(e.route === 'accountant' || e.company_slug || e.event === 'reminder_sent')
        )
          continue;
        const k = /^(?:[0-9a-f]{64}|mid-[0-9a-f]+)$/.test(e.messageKey) ? e.messageKey : null;
        const stamp = Date.parse(e.ts);
        if (!Number.isFinite(stamp)) {
          bad++;
          continue;
        }
        if (center !== null && Math.abs(stamp - center) > 5 * 60 * 1000) continue;
        const f = e.recordedFile || e.receiptFile || e.file;
        const row = {
          a,
          ts: new Date(stamp).toISOString(),
          event: e.event,
          key: mid(k),
          g: group(e.groupId),
          s: sender(e.sender),
          b: body(e.body),
          r: reply(e.reply),
          f: f ? file(JSON.stringify([a, e.company_slug, path.basename(String(f))])) : '-',
        };
        const details = [];
        if (e.deliveryId) details.push(delivery(e.deliveryId));
        if (e.event === 'accountant_inbound') {
          details.push(worker(e.workerPid));
          for (const [label, n] of [
            ['received', e.receivedAt],
            ['sent', e.waTimestamp * 1000],
          ]) {
            if (Number.isSafeInteger(n) && n > 0 && n < 8640000000000000)
              details.push(label + '=' + new Date(n).toISOString());
          }
          for (const [label, value] of Object.entries({
            id: e.idKey,
            serialized: e.serializedKey,
            dollar1: e.alternateKey,
            raw: e.rawKey,
            parent: e.parentKey,
            quoted: e.quotedKey,
          })) {
            details.push(label + '=' + mid(value));
          }
          if (typeof e.hd === 'boolean') details.push('HD=' + e.hd);
          if (typeof e.history === 'boolean') details.push('history=' + e.history);
          if (/^[A-Z0-9_]{1,40}$/.test(e.association)) details.push('link=' + e.association);
        }
        if (e.event === 'inbound_duplicate' && ['claimed', 'queued'].includes(e.phase)) details.push(e.phase);
        if (Number.isSafeInteger(e.width) && Number.isSafeInteger(e.height)) details.push(e.width + 'x' + e.height);
        if (e.dualUpload === true) details.push('hd-copy');
        if (e.event === 'reply_sent' && e.sentKey) details.push('sent=' + mid(e.sentKey));
        if (/^[a-f0-9]{16}$/.test(e.contentHash)) details.push('content=' + e.contentHash);
        const bytes = e.bytes ?? e.mediaBytes;
        if (Number.isSafeInteger(bytes)) details.push('bytes=' + bytes);
        row.details = details.join(' ');
        if (e.event === 'receipt_duplicate') row.archived = e.archived === true;
        if (k) {
          const ident = a + ':' + k;
          if (!keys.has(ident)) keys.set(ident, { a, key: row.key, claims: 0, sends: 0, records: 0, blocked: 0 });
          const x = keys.get(ident);
          if (e.event === 'inbound_claimed') x.claims++;
          if (sends.has(e.event)) x.sends++;
          if (e.event === 'receipt_recorded') x.records++;
          if (e.event === 'inbound_duplicate') x.blocked++;
        }
        seen++;
        events.push(row);
      }
    }
    const socketLog = log.replace(/\.log$/, '.socket.log');
    if (cmd === 'check')
      for (const source of [socketLog + '.1', socketLog]) {
        if (!exists(source)) continue;
        for await (const line of createInterface({ input: fs.createReadStream(source), crlfDelay: Infinity })) {
          let e;
          try {
            e = JSON.parse(line);
          } catch {
            continue;
          }
          const stamp = Date.parse(e?.ts);
          // Raw frames carry no message identity; they stay in the file itself.
          if (!Number.isFinite(stamp) || !['stanza', 'store'].includes(e.layer)) continue;
          if (center !== null && Math.abs(stamp - center) > 5 * 60 * 1000) continue;
          const k = /^mid-[0-9a-f]+$/.test(e.messageKey) ? e.messageKey : null;
          const word = (v) => (/^[\w:@-]{1,40}$/.test(v) ? v : '-');
          const extra = ['type', 'class', 'offline', 'retry', 'edit', 'ack', 'mediaType']
            .filter((name) => e[name] !== undefined)
            .map((name) => name + '=' + word(String(e[name])));
          sockets.push(
            [new Date(stamp).toISOString(), a, mid(k), e.layer, e.dir === 'out' ? 'out' : 'in', word(e.tag || e.event)]
              .concat(word(e.chat), extra)
              .join(' '),
          );
        }
      }
    if (cmd === 'check')
      console.log(a, {
        socketLog: exists(socketLog),
        log: exists(log),
        accountant: acc?.accountant !== false,
        claimFolder: exists(join(run, '.inbound-v1')),
        events: seen,
        invalidLines: bad,
      });
    if (cmd === 'list') console.log(a, acc?.label || id);
    for (const slug of dirs(tdir)) {
      const dir = join(tdir, slug),
        state = join(dir, 'state.json');
      if (!exists(state)) continue;
      const label = 'T' + (templates.length + 1);
      templates.push({ dir, state });
      if (cmd === 'export') continue;
      try {
        const s = read(state),
          cur = join(dir, 'current.json');
        if (cmd === 'list')
          console.log(label, slug, { active: s.active, draft: s.draft, versions: Object.keys(s.versions || {}) });
        else {
          const entries = s.book?.entries || [],
            tally = new Map();
          for (const x of entries)
            if (x.file) {
              const id = file(JSON.stringify([a, slug, path.basename(x.file)]));
              tally.set(id, (tally.get(id) || 0) + 1);
            }
          console.log(label, a, group(s.groupId), {
            active: !!s.active,
            currentMatches: !!s.active && exists(cur) && read(cur).version === s.active,
            entries: entries.length,
            repeatedFiles: [...tally].filter(([, n]) => n > 1),
          });
        }
      } catch {
        console.log(label, 'Unreadable template state');
      }
    }
  }
  if (cmd === 'export') {
    const t = templates.find((_, n) => which === 'T' + (n + 1));
    if (!t) throw Error('Choose a template from list first.');
    const s = read(t.state),
      v = ['active', 'draft'].includes(version) ? s[version] : version;
    if (!v || !Object.hasOwn(s.versions, v) || !s.versions[v].skill)
      throw Error('Requested skill not found. Check list.');
    const out = path.resolve('accountant-' + which + '-' + new Date().toISOString().replace(/[^0-9]/g, '') + '.json');
    fs.writeFileSync(out, JSON.stringify(s.versions[v].skill, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log('Private skill saved:', out);
    return;
  }
  if (!templates.length) console.log('No saved templates here.');
  if (cmd !== 'check') return;
  const rows = [...keys.values()];
  console.log('Delivery traces:', events.filter((e) => e.event === 'accountant_inbound').length);
  if (!events.some((e) => e.event === 'accountant_inbound'))
    console.log('No arrival metadata in selected events. Older workers only log processing time and message keys.');
  console.log('Key counts', {
    keys: rows.length,
    blocked: events.filter((e) => e.event === 'inbound_duplicate').length,
    missingId: events.filter((e) => e.event === 'inbound_missing_id').length,
    duplicateMedia: events.filter((e) => e.event === 'receipt_duplicate').length,
    repliesWithoutKey: events.filter((e) => sends.has(e.event) && e.key === '-').length,
  });
  const owners = new Map();
  for (const r of rows) if (r.claims) owners.set(r.key, (owners.get(r.key) || new Set()).add(r.a));
  console.log(
    'Same message claimed by more than one account (both answer the group)',
    [...owners].filter(([, set]) => set.size > 1).map(([key, set]) => key + ' ' + [...set].join('+')),
  );
  console.log(
    'Multiple claims, sends or records per key',
    rows.filter((r) => r.claims > 1 || r.sends > 1 || r.records > 1),
  );
  console.log(
    center === null ? 'Last 120 events UTC.' : 'Events within 5 minutes UTC.',
    'D=delivery W=worker M=message A=account G=group S=sender B=body R=reply F=file. Aliases apply only within this run. Dash means empty or unavailable.',
  );
  for (const e of events.sort((x, y) => x.ts.localeCompare(y.ts)).slice(center === null ? -120 : 0))
    console.log(
      e.ts,
      e.a,
      e.key,
      e.event,
      e.g,
      e.s,
      e.b,
      e.r,
      e.f,
      e.details,
      e.archived === undefined ? '' : 'archived=' + e.archived,
    );
  console.log(center === null ? 'Last 200 socket entries UTC.' : 'Socket entries within 5 minutes UTC.');
  for (const line of sockets.sort().slice(center === null ? -200 : 0)) console.log(line);
}
main().catch((e) => {
  console.error(
    e.code || e.name === 'SyntaxError' ? 'Cannot read data or create export. Check permissions and JSON.' : e.message,
  );
  process.exitCode = 1;
});
