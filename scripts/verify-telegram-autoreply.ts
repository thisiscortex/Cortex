import { messengerSource } from './messenger-runtime-source.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  STATE_DIR,
  TELEGRAM_BOT_EVENT_LOG_FILE,
  TELEGRAM_BOT_LOG_FILE,
  TELEGRAM_BOT_QR_FILE,
  TELEGRAM_BOT_STATE_FILE,
  TELEGRAM_CREDENTIALS_FILE,
  TELEGRAM_SESSION_FILE,
  TELEGRAM_AUTOREPLY_DIR,
} from '../lib/paths';
import { DEFAULT_TELEGRAM_SYSTEM_PROMPT } from '../lib/settings';
import {
  BUNDLED_APP_STORE_PRODUCTS,
  KNOWN_PRODUCT_IDS,
  TELEGRAM_AUTOREPLY_PRODUCT_ID,
} from '../lib/appstore';

const {
  FORBIDDEN_STANDALONE_ROOT_ENTRIES,
  FORBIDDEN_STANDALONE_SUBTREES,
  STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
} = require('../electron/standalone-state-policy.js');

const {
  contactKey,
  createSettingsReader,
  normalizeAutoReplyProviders,
} = require(messengerSource('bot', 'shared', 'settings.js'));

const REPO_ROOT = path.join(__dirname, '..');
const HARNESS = path.join(REPO_ROOT, 'scripts', 'telegram-autoreply', 'sidecar-harness.js');

interface Observed {
  scenario: string;
  finalState: string | null;
  qrAtIssue?: string;
  stateAtQr?: string;
  stateAtPassword?: string;
  passwordReceived?: boolean;
  qrFileRemains: boolean;
  sessionMode: number | null;
  sessions: string[];
  events: string[];
  secretLeaked: boolean;
  spawns: { bin: string; args: string[] }[];
  spawnsAfterGroup: number;
  spawnsAfterEmpty: number;
  batchedTurns: number;
  splitTurns: number;
  replies: string[];
  credentialsPassed?: { apiId: number; apiHashMatches: boolean };
  ipcOut: { type: string; accepted?: boolean }[];
}

function stateRoot(options: { credentials?: boolean; storedSession?: boolean } = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-telegram-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    defaultProvider: 'claude',
    // WhatsApp is deliberately left off: proving the two are independent.
    autoReplyProviders: { claude: false, codex: false, local: false },
    whatsappSystemPrompt: 'WHATSAPP-PERSONA',
    telegramAutoReplyProviders: { claude: true, codex: false, local: false },
    telegramSystemPrompt: 'TELEGRAM-PERSONA',
  }));
  // A pre-existing WhatsApp entry, so key collisions would be visible.
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({
    '41761111111@c.us': { sessionId: 'wa-1', name: 'WA contact', provider: 'claude' },
  }));
  if (options.credentials !== false) {
    fs.writeFileSync(path.join(dir, '.telegram-credentials.json'), JSON.stringify({
      apiId: 111222,
      apiHash: 'a'.repeat(32),
    }));
  }
  if (options.storedSession) {
    fs.writeFileSync(path.join(dir, '.telegram-session'), 'EXISTING-SESSION-STRING');
  }
  return dir;
}

function runSidecar(scenario: string, root: string): { observed: Observed | null; status: number; stdout: string } {
  const result = spawnSync('node', [HARNESS], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    // A short batch gap keeps the run fast while still exercising batching.
    env: { ...process.env, CORTEX_PROJECT_DIR: root, SCENARIO: scenario, CORTEX_AUTOREPLY_BATCH_MS: '150' },
  });
  const stdout = result.stdout || '';
  const marker = stdout.indexOf('__OBSERVED__');
  const observed = marker === -1
    ? null
    : JSON.parse(stdout.slice(marker + '__OBSERVED__'.length).split('\n')[0]) as Observed;
  return { observed, status: result.status ?? -1, stdout };
}

function assertCommonLifecycle(observed: Observed): void {
  const { scenario } = observed;
  assert.equal(observed.finalState, 'ready', `[${scenario}] the sidecar must reach the ready state`);

  // The session string is full account access: owner-only on disk, and absent
  // from every log and IPC message.
  assert.equal(observed.sessionMode, 0o600, `[${scenario}] .telegram-session must be mode 0600`);
  assert.equal(observed.secretLeaked, false, `[${scenario}] no secret may reach a log or the IPC channel`);

  // Telegram ids are namespaced; the WhatsApp key is left exactly as it was.
  assert.ok(
    observed.sessions.includes('telegram:987654321'),
    `[${scenario}] the Telegram contact must be namespaced in sessions.json`,
  );
  assert.ok(
    observed.sessions.includes('41761111111@c.us'),
    `[${scenario}] the pre-existing WhatsApp session key must survive untouched`,
  );

  // Auto-reply is direct-message only.
  assert.equal(observed.spawnsAfterGroup, 0, `[${scenario}] a group message must not start an engine turn`);
  assert.ok(observed.events.includes('group_ignored'), `[${scenario}] an ignored group must be logged`);
  assert.equal(
    observed.spawnsAfterEmpty, 0,
    `[${scenario}] a message with no text must be skipped rather than answered`,
  );

  // The DM turn used Telegram's own persona, not WhatsApp's.
  const claude = observed.spawns.find((entry) => entry.bin.includes('claude'));
  assert.ok(claude, `[${scenario}] a direct message must start a Claude turn`);
  assert.ok(
    claude.args.includes('--system-prompt') && claude.args.includes('TELEGRAM-PERSONA'),
    `[${scenario}] the Telegram persona must be passed to the CLI`,
  );
  assert.ok(
    !claude.args.includes('WHATSAPP-PERSONA'),
    `[${scenario}] the WhatsApp persona must never leak into a Telegram turn`,
  );
  assert.deepEqual(observed.replies, ['STUBBED REPLY', 'STUBBED REPLY'], `[${scenario}] each contact gets one reply`);
  assert.equal(observed.batchedTurns, 1, `[${scenario}] quick messages from one person must become one turn`);
  assert.equal(observed.splitTurns, 0, `[${scenario}] batched messages must not also be answered one by one`);
  assert.ok(observed.events.includes('reply_sent'), `[${scenario}] a sent reply must be logged`);
}

function verifyPaths(): void {
  for (const [name, file] of Object.entries({
    TELEGRAM_BOT_STATE_FILE,
    TELEGRAM_BOT_QR_FILE,
    TELEGRAM_BOT_LOG_FILE,
    TELEGRAM_BOT_EVENT_LOG_FILE,
    TELEGRAM_SESSION_FILE,
    TELEGRAM_CREDENTIALS_FILE,
    TELEGRAM_AUTOREPLY_DIR,
  })) {
    assert.equal(
      path.dirname(file) === STATE_DIR || file.startsWith(STATE_DIR + path.sep), true,
      `${name} must live under the Cortex state root, not the checkout`,
    );
  }
  // The WhatsApp sidecar's files must not be reused: a shared state or log file
  // would let one messenger's lifecycle overwrite the other's.
  const telegram = [TELEGRAM_BOT_STATE_FILE, TELEGRAM_BOT_QR_FILE, TELEGRAM_BOT_LOG_FILE, TELEGRAM_BOT_EVENT_LOG_FILE];
  const whatsapp = ['.bot-state.json', '.bot-qr.txt', '.bot-log.txt', 'bot.log'].map((f) => path.join(STATE_DIR, f));
  for (const file of telegram) {
    assert.ok(!whatsapp.includes(file), `${file} collides with a WhatsApp sidecar file`);
  }
}

function verifyStatePolicy(): void {
  for (const entry of [
    '.telegram-session',
    '.telegram-credentials.json',
    '.telegram-bot-state.json',
    '.telegram-bot-qr.txt',
    '.telegram-bot-log.txt',
    'telegram-bot.log',
  ]) {
    assert.ok(
      FORBIDDEN_STANDALONE_ROOT_ENTRIES.includes(entry),
      `${entry} must be forbidden in a packaged standalone build`,
    );
  }
  assert.ok(
    FORBIDDEN_STANDALONE_SUBTREES.includes('telegram-autoreply'),
    'the telegram-autoreply run directory must never be packaged',
  );
  for (const pattern of ['.telegram-session', '.telegram-credentials.json', 'telegram-autoreply/**']) {
    assert.ok(
      STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES.includes(pattern),
      `missing Next tracing exclusion: ${pattern}`,
    );
  }
}

function verifySharedSettings(): void {
  // WhatsApp keys must stay byte-identical; everything else is namespaced.
  assert.equal(contactKey('whatsapp', '41761234567@c.us'), '41761234567@c.us');
  assert.equal(contactKey('telegram', 123456789), 'telegram:123456789');
  assert.notEqual(contactKey('telegram', '123'), contactKey('whatsapp', '123'));

  // At most one provider answers a messenger, whichever platform asks.
  assert.deepEqual(
    normalizeAutoReplyProviders({ defaultProvider: 'codex', autoReplyProviders: { claude: true, codex: true, local: true } }),
    { claude: false, codex: true, local: false },
  );
  assert.deepEqual(
    normalizeAutoReplyProviders({ defaultProvider: 'local', autoReplyProviders: { claude: true, codex: true, local: false } }),
    { claude: true, codex: false, local: false },
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-telegram-settings-'));
  try {
    const settingsFile = path.join(dir, 'settings.json');
    const sessionsFile = path.join(dir, 'sessions.json');
    const reader = (promptKey: string, providersKey: string, defaultPrompt: string) =>
      createSettingsReader({ settingsFile, sessionsFile, promptKey, providersKey, defaultPrompt });
    const whatsapp = () => reader('whatsappSystemPrompt', 'autoReplyProviders', 'WA-DEFAULT');
    const telegram = () => reader('telegramSystemPrompt', 'telegramAutoReplyProviders', DEFAULT_TELEGRAM_SYSTEM_PROMPT);

    // The legacy WhatsApp-only flag must never switch Telegram on.
    fs.writeFileSync(settingsFile, JSON.stringify({ autoReplyEnabled: true, defaultProvider: 'codex' }));
    assert.deepEqual(whatsapp().loadSettings().autoReplyProviders, { claude: false, codex: true, local: false });
    assert.deepEqual(
      telegram().loadSettings().autoReplyProviders, { claude: false, codex: false, local: false },
      'autoReplyEnabled is a WhatsApp legacy field and must not enable Telegram',
    );

    // Each messenger reads only its own keys.
    fs.writeFileSync(settingsFile, JSON.stringify({
      defaultProvider: 'claude',
      autoReplyProviders: { claude: true, codex: false, local: false },
      whatsappSystemPrompt: 'WA-PERSONA',
      telegramAutoReplyProviders: { claude: false, codex: false, local: true },
      telegramSystemPrompt: 'TG-PERSONA',
    }));
    assert.equal(whatsapp().loadSettings().systemPrompt, 'WA-PERSONA');
    assert.equal(telegram().loadSettings().systemPrompt, 'TG-PERSONA');
    assert.deepEqual(telegram().loadSettings().autoReplyProviders, { claude: false, codex: false, local: true });

    // A blank persona falls back rather than sending an empty system prompt.
    fs.writeFileSync(settingsFile, JSON.stringify({ telegramSystemPrompt: '   ' }));
    assert.equal(telegram().loadSettings().systemPrompt, DEFAULT_TELEGRAM_SYSTEM_PROMPT);

    // Auto-reply off for every provider yields no provider at all.
    fs.writeFileSync(settingsFile, JSON.stringify({ defaultProvider: 'claude' }));
    fs.writeFileSync(sessionsFile, JSON.stringify({ 'telegram:1': { sessionId: 's', provider: 'claude' } }));
    const off = telegram();
    assert.equal(off.resolveProvider('telegram:1', off.loadSettings()), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function verifyCredentialsModule(): void {
  // Loaded lazily so the module reads the temporary state root below.
  const previous = process.env.CORTEX_PROJECT_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-telegram-creds-'));
  try {
    process.env.CORTEX_PROJECT_DIR = dir;
    const modulePath = require.resolve('../lib/telegram-config.ts');
    delete require.cache[modulePath];
    delete require.cache[require.resolve('../lib/paths.ts')];
    const config = require('../lib/telegram-config.ts');

    assert.equal(config.loadTelegramCredentials(), null, 'a fresh state root has no credentials');
    assert.equal(config.getTelegramCredentialsView().configured, false);

    for (const bad of [
      { apiId: 0, apiHash: 'a'.repeat(32) },
      { apiId: 'abc', apiHash: 'a'.repeat(32) },
      { apiId: 111222, apiHash: 'too-short' },
      { apiId: 111222, apiHash: 'z'.repeat(32) },
    ]) {
      assert.throws(() => config.saveTelegramCredentials(bad), /api_id|api_hash/, `must reject ${JSON.stringify(bad)}`);
    }

    const view = config.saveTelegramCredentials({ apiId: 111222, apiHash: 'A'.repeat(32) });
    assert.equal(view.configured, true);
    assert.equal(view.apiId, 111222);
    assert.equal(view.apiHashConfigured, true);
    assert.ok(!('apiHash' in view), 'the view must never carry api_hash');
    assert.equal(JSON.stringify(view).includes('A'.repeat(32)), false, 'api_hash must not be serialisable from the view');

    const credentialsFile = path.join(dir, '.telegram-credentials.json');
    assert.equal(fs.statSync(credentialsFile).mode & 0o777, 0o600, 'credentials must be owner-only');

    // Re-saving without a hash keeps the stored one, so the renderer never has
    // to hold the secret to correct an api_id.
    const updated = config.saveTelegramCredentials({ apiId: 333444, apiHash: '' });
    assert.equal(updated.apiId, 333444);
    assert.equal(config.loadTelegramCredentials().apiHash, 'A'.repeat(32));

    // Unlinking forgets the login but keeps the application credentials.
    fs.writeFileSync(path.join(dir, '.telegram-session'), 'SESSION');
    assert.equal(config.telegramLinked(), true);
    config.clearTelegramSession();
    assert.equal(config.telegramLinked(), false);
    assert.equal(config.loadTelegramCredentials()?.apiId, 333444, 'unlinking must keep api_id/api_hash by default');
    config.clearTelegramSession({ revokeCredentials: true });
    assert.equal(config.loadTelegramCredentials(), null, 'an explicit revoke must drop the credentials too');
  } finally {
    if (previous === undefined) delete process.env.CORTEX_PROJECT_DIR;
    else process.env.CORTEX_PROJECT_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function verifyLifecycle(): void {
  // 1. A first run issues a QR, then clears it and stores the session.
  {
    const root = stateRoot();
    try {
      const { observed } = runSidecar('fresh', root);
      assert.ok(observed, 'the fresh-login harness must report observations');
      assert.ok(observed.qrAtIssue?.startsWith('tg://login?token='), 'a tg:// login URL must be offered');
      assert.equal(observed.stateAtQr, 'qr', 'the state must be "qr" while a code is pending');
      assert.equal(observed.qrFileRemains, false, 'the QR must be cleared once the login completes');
      assert.equal(observed.credentialsPassed?.apiId, 111222, 'the stored api_id must be used');
      assert.equal(observed.credentialsPassed?.apiHashMatches, true, 'the stored api_hash must be used');
      assert.ok(observed.events.includes('qr_issued'));
      assertCommonLifecycle(observed);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  // 2. A stored session reconnects with no QR at all.
  {
    const root = stateRoot({ storedSession: true });
    try {
      const { observed } = runSidecar('stored', root);
      assert.ok(observed, 'the stored-session harness must report observations');
      assert.equal(observed.qrFileRemains, false);
      assert.ok(!observed.events.includes('qr_issued'), 'a stored session must not ask for a QR again');
      assertCommonLifecycle(observed);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  // 3. Two-step verification waits for a password delivered over IPC.
  {
    const root = stateRoot();
    try {
      const { observed } = runSidecar('twofa', root);
      assert.ok(observed, 'the 2FA harness must report observations');
      assert.equal(observed.stateAtPassword, 'password', 'the state must be "password" while waiting');
      assert.equal(observed.passwordReceived, true, 'the password must reach the login flow');
      assert.ok(observed.events.includes('password_required'));
      const ack = observed.ipcOut.find((message) => message.type === 'telegram-password-received');
      assert.ok(ack?.accepted === true, 'the sidecar must acknowledge that a waiter accepted the password');
      assertCommonLifecycle(observed);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  // 4. Without api_id/api_hash the sidecar refuses to start instead of looping.
  {
    const root = stateRoot({ credentials: false });
    try {
      const { status } = runSidecar('fresh', root);
      assert.notEqual(status, 0, 'a sidecar with no credentials must exit non-zero');
      const state = JSON.parse(fs.readFileSync(path.join(root, '.telegram-bot-state.json'), 'utf8'));
      assert.equal(state.state, 'needs_credentials', 'the refusal must be visible to the UI');
      assert.equal(fs.existsSync(path.join(root, '.telegram-bot-qr.txt')), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

function verifyStoreProduct(): void {
  assert.ok(
    KNOWN_PRODUCT_IDS.has(TELEGRAM_AUTOREPLY_PRODUCT_ID),
    'the Telegram product id must be accepted by settings validation',
  );
  const product = BUNDLED_APP_STORE_PRODUCTS.find((entry) => entry.id === TELEGRAM_AUTOREPLY_PRODUCT_ID);
  assert.ok(product, 'Telegram auto-reply must be bundled so it survives a remote catalog outage');
  assert.equal(product.kind, 'addon');
  assert.equal(product.status, 'available');
  assert.equal(product.installer, 'script', 'the add-on installs its own runtime package');
  // The card must not imply the WhatsApp Accountant's capabilities.
  const copy = `${product.tagline} ${product.description}`.toLowerCase();
  for (const forbidden of ['accountant', 'receipt', 'ledger', 'invoice']) {
    assert.ok(!copy.includes(forbidden), `the Telegram listing must not promise "${forbidden}"`);
  }
  assert.ok(
    copy.includes('my.telegram.org'),
    'the listing must say the user supplies their own api_id/api_hash',
  );
}

function verifyUninstallStopsTheSidecar(): void {
  // Uninstalling hides the panel, so a still-running sidecar would keep
  // answering as the user's own account with no visible way to stop it.
  const route = fs.readFileSync(path.join(REPO_ROOT, 'app', 'api', 'settings', 'route.ts'), 'utf8');
  assert.ok(
    /TELEGRAM_AUTOREPLY_PRODUCT_ID\)\s*\{[\s\S]*?stopTelegramBot\(\)/.test(route),
    'uninstalling the Telegram add-on must stop its sidecar',
  );
  assert.ok(
    /TELEGRAM_AUTOREPLY_PRODUCT_ID\)\s*\{[\s\S]*?telegramAutoReplyProviders/.test(route),
    'uninstalling the Telegram add-on must clear its auto-reply providers',
  );
}

async function verifyRouteContracts(): Promise<void> {
  const previous = process.env.CORTEX_PROJECT_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-telegram-routes-'));
  try {
    process.env.CORTEX_PROJECT_DIR = dir;
    for (const id of Object.keys(require.cache)) {
      if (id.includes('/lib/paths.ts') || id.includes('/lib/telegram-')) delete require.cache[id];
    }
    const bot = require('../app/api/telegram-bot/route.ts');
    const credentials = require('../app/api/telegram-bot/credentials/route.ts');
    const password = require('../app/api/telegram-bot/password/route.ts');
    const qr = require('../app/api/telegram-bot/qr/route.ts');

    const json = (body: unknown) => new Request('http://localhost/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

    // Status is readable before anything is configured.
    const status = await (await bot.GET()).json();
    assert.equal(status.running, false);
    assert.equal(status.state, 'stopped');
    assert.equal(status.credentialsConfigured, false);

    // Starting without credentials is refused with a message, not a crash.
    const refused = await (await bot.POST(json({ action: 'start' }))).json();
    assert.equal(refused.ok, false);
    assert.match(refused.error, /my\.telegram\.org/);

    const unknown = await bot.POST(json({ action: 'nope' }));
    assert.equal(unknown.status, 400);

    // The credentials route validates, and never returns api_hash.
    const bad = await credentials.PUT(json({ apiId: 1, apiHash: 'nope' }));
    assert.equal(bad.status, 400);
    const saved = await credentials.PUT(json({ apiId: 111222, apiHash: 'b'.repeat(32) }));
    assert.equal(saved.status, 200);
    const savedBody = await saved.json();
    assert.equal(savedBody.credentials.configured, true);
    assert.equal(JSON.stringify(savedBody).includes('b'.repeat(32)), false, 'api_hash must never be returned');

    const view = await (await credentials.GET()).json();
    assert.equal(view.credentials.apiId, 111222);
    assert.equal(JSON.stringify(view).includes('b'.repeat(32)), false, 'GET must never return api_hash');

    // A password with no waiting sidecar is refused rather than dropped.
    const noPassword = await password.POST(json({}));
    assert.equal(noPassword.status, 400);
    const notWaiting = await password.POST(json({ password: 'x' }));
    assert.equal(notWaiting.status, 409);
    assert.equal(JSON.stringify(await notWaiting.json()).includes('x'), false, 'the password must not be echoed');

    // With no QR issued, the route answers null rather than erroring.
    assert.deepEqual(await (await qr.GET()).json(), { dataUrl: null });

    // DELETE forgets the login; the credentials survive unless revoked.
    fs.writeFileSync(path.join(dir, '.telegram-session'), 'SESSION');
    const unlinked = await (await credentials.DELETE(json({}))).json();
    assert.equal(unlinked.credentials.linked, false);
    assert.equal(unlinked.credentials.configured, true);
    const revoked = await (await credentials.DELETE(json({ revokeCredentials: true }))).json();
    assert.equal(revoked.credentials.configured, false);
  } finally {
    if (previous === undefined) delete process.env.CORTEX_PROJECT_DIR;
    else process.env.CORTEX_PROJECT_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  verifyPaths();
  verifyStoreProduct();
  verifyUninstallStopsTheSidecar();
  verifyStatePolicy();
  verifySharedSettings();
  verifyCredentialsModule();
  await verifyRouteContracts();
  verifyLifecycle();
  console.log('Telegram auto-reply verified: paths, store product, uninstall, packaging policy, shared settings, credentials, route contracts, and the four sidecar lifecycles.');
}

await main();
