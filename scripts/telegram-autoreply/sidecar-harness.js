// Drives bot/telegram/index.js against a stubbed MTProto client and a stubbed
// provider CLI so the full login/auto-reply lifecycle is verifiable without a
// real Telegram account, an api_id, or a network.
//
// Invoked by scripts/verify-telegram-autoreply.ts with CORTEX_PROJECT_DIR
// pointing at a throwaway state root and SCENARIO selecting the path to prove.
// It prints one JSON line of observations, which the verifier asserts on.
const Module = require('module');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

const SCENARIO = process.env.SCENARIO || 'fresh';
const ROOT = process.env.CORTEX_PROJECT_DIR;
const API_ID = 111222;
const API_HASH = 'a'.repeat(32);
const PASSWORD = 'SECRET-2FA-PASSWORD';
const SESSION_SECRET = 'NEW-SESSION-STRING-SECRET';

const readState = () => JSON.parse(fs.readFileSync(path.join(ROOT, '.telegram-bot-state.json'), 'utf8'));
const observed = { scenario: SCENARIO, spawns: [], replies: [], ipcOut: [] };

// ── Stub the provider CLI ───────────────────────────────
require('child_process').spawn = function (bin, args) {
  observed.spawns.push({ bin: String(bin), args: args.map(String) });
  const proc = new EventEmitter();
  proc.pid = 777;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.stdin = { end() {} };
  setImmediate(() => {
    proc.stdout.emit('data', JSON.stringify({ session_id: 'tg-sess', result: 'STUBBED REPLY' }));
    proc.emit('close', 0);
  });
  return proc;
};

// ── Stub teleproto ──────────────────────────────────────
let eventHandler = null;

class FakeStringSession {
  constructor(saved) { this.saved = saved || ''; }
  save() { return this.saved || SESSION_SECRET; }
}

class FakeTelegramClient {
  constructor(session, apiId, apiHash) {
    this.session = session;
    observed.constructedWith = { apiId, apiHashLength: String(apiHash).length };
  }
  async connect() {}
  async checkAuthorization() { return SCENARIO === 'stored'; }
  async signInUserWithQrCode(credentials, params) {
    observed.credentialsPassed = {
      apiId: credentials.apiId,
      apiHashMatches: credentials.apiHash === API_HASH,
    };
    await params.qrCode({ token: Buffer.from('TOKEN-BYTES') });
    // Both the QR file and the 'qr' state are cleared the moment login
    // succeeds, so they can only be observed from inside the callback.
    observed.qrAtIssue = fs.readFileSync(path.join(ROOT, '.telegram-bot-qr.txt'), 'utf8');
    observed.stateAtQr = readState().state;
    if (SCENARIO === 'twofa') {
      const pending = params.password('a-hint');
      await new Promise((resolve) => setTimeout(resolve, 40));
      observed.stateAtPassword = readState().state;
      observed.passwordReceived = (await pending) === PASSWORD;
    }
    return { username: 'testuser' };
  }
  async getMe() { return { username: 'testuser' }; }
  addEventHandler(fn) { eventHandler = fn; }
  async destroy() { observed.destroyed = true; }
}

Module._load = ((realLoad) => function (request) {
  if (request === 'teleproto') {
    return { TelegramClient: FakeTelegramClient, Logger: class { constructor(level) { this.level = level; } } };
  }
  if (request === 'teleproto/sessions') return { StringSession: FakeStringSession };
  if (request === 'teleproto/events') return { NewMessage: class { constructor(options) { this.options = options; } } };
  return realLoad.apply(this, arguments);
})(Module._load);

// Give the sidecar a live IPC channel so its password wiring is exercised.
process.send = (message, callback) => {
  observed.ipcOut.push(message.type === 'messenger-session-update' ? { type: message.type } : message);
  if (message.type === 'messenger-session-update') {
    const file = path.join(ROOT, 'sessions.json');
    const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
    entries[message.key] = message.entry;
    fs.writeFileSync(file, JSON.stringify(entries));
    setImmediate(() => process.emit('message', { type: 'messenger-session-result', requestId: message.requestId, ok: true }));
  }
  callback?.(null);
  return true;
};

const sourceRoot = process.env.CORTEX_MESSENGER_SOURCE_ROOT || path.resolve(__dirname, '..', '..', '..', 'cortex-messenger-runtime');
require(path.join(sourceRoot, 'bot', 'telegram', 'index.js'));

if (SCENARIO === 'twofa') {
  setTimeout(() => process.emit('message', { type: 'telegram-password', password: PASSWORD }), 120);
}

// ── Exercise message routing once the sidecar is ready ──
(async () => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try { if (readState().state === 'ready' && eventHandler) break; } catch { /* not written yet */ }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  observed.finalState = (() => { try { return readState().state; } catch { return null; } })();

  if (eventHandler) {
    // A group message must never start an engine turn.
    await eventHandler({ isPrivate: false, message: { chatId: -100123 } });
    observed.spawnsAfterGroup = observed.spawns.length;

    // A text-free DM (sticker, photo) must be skipped, not answered blank.
    await eventHandler({
      isPrivate: true,
      message: {
        senderId: 555, text: '',
        async getSender() { return { username: 'silent' }; },
        async reply({ message }) { observed.replies.push(message); },
      },
    });
    observed.spawnsAfterEmpty = observed.spawns.length;

    // A normal DM is answered, and the session is pinned.
    await eventHandler({
      isPrivate: true,
      message: {
        senderId: 987654321, text: 'bonjour',
        async getSender() { return { username: 'nguoidung', firstName: 'Léa' }; },
        async reply({ message }) { observed.replies.push(message); },
      },
    });

    // Two quick messages from one person become one turn and one reply.
    for (const text of ['un', 'deux']) {
      await eventHandler({
        isPrivate: true,
        message: {
          senderId: 111222333, text,
          async getSender() { return { username: 'nhanh' }; },
          async reply({ message }) { observed.replies.push(message); },
        },
      });
    }

    // Replies are sent once the batch gap has passed.
    const replyDeadline = Date.now() + 5000;
    while (observed.replies.length < 2 && Date.now() < replyDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    observed.batchedTurns = observed.spawns.filter((entry) => entry.args.some((arg) => arg.includes('un\ndeux'))).length;
    observed.splitTurns = observed.spawns.filter((entry) => entry.args.some((arg) => arg === 'deux' || arg === 'un')).length;
  }

  const readIfExists = (file) => { try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch { return ''; } };
  const sessionFile = path.join(ROOT, '.telegram-session');
  observed.sessionMode = fs.existsSync(sessionFile) ? (fs.statSync(sessionFile).mode & 0o777) : null;
  observed.qrFileRemains = fs.existsSync(path.join(ROOT, '.telegram-bot-qr.txt'));
  observed.sessions = Object.keys(JSON.parse(readIfExists('sessions.json') || '{}'));
  const eventLog = readIfExists('telegram-bot.log');
  observed.events = [...new Set(eventLog.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line).event))];
  // Secrets must never reach any log or the IPC channel.
  const haystack = eventLog + JSON.stringify(observed.ipcOut);
  observed.secretLeaked = haystack.includes(SESSION_SECRET) || haystack.includes(API_HASH) || haystack.includes(PASSWORD);

  process.stdout.write('\n__OBSERVED__' + JSON.stringify(observed) + '\n');
  // KEEP_ALIVE lets the orphan test hold a real, fully wired sidecar open so its
  // parent can be killed underneath it.
  if (process.env.KEEP_ALIVE === '1') {
    setInterval(() => {}, 1000);
    return;
  }
  process.exit(0);
})();
