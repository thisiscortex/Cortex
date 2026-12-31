const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const { createAccountantConfigLoader } = require('./accountant/config');
const { createCompanyEngine } = require('./accountant/engine');
const { createCompanyMessageHandler } = require('./accountant/handler');
const { createReminderScheduler } = require('./accountant/reminders');
const { createStateWriter, ts } = require('./shared/state');
const { createSettingsReader, contactKey } = require('./shared/settings');
const { recordOutbound, withOutboundNote } = require('./shared/outbound');
const { createEngine, findBin } = require('./shared/engine');
const { createReplyLimiter } = require('./shared/reply-guard');
const { createReflexClient, handleReflexCommand, parseReflexBatch, parseReflexCommand, reportReflexEvent } = require('./shared/reflex-command');
const { captureDelivery, messageKey, messageId } = require('./shared/message-trace');
const { attachSocketLog } = require('./shared/socket-log');
const { createDirectInbox, createInboundGuard } = require('./shared/inbound');
const { guardAgainstOrphaning } = require('./shared/orphan-guard');
const { ensureChromeReady, ChromeSetupError } = require('./shared/chrome-health');
const { watchLoginPage } = require('./shared/login-page');
const { createHostProviderClient } = require('./shared/host-provider');

// Anchor shared state to the configured Cortex state root so the bot and the
// Next.js UI read and write the same settings.json / sessions.json regardless
// of whether development runs this source from a checkout or a provisioned copy.
const ROOT = process.env.CORTEX_PROJECT_DIR || path.join(__dirname, '..');
const WHATSAPP_ACCOUNT_ID = process.env.CORTEX_WHATSAPP_ACCOUNT_ID || 'legacy-default';
// Direct-message auto-reply is free. Group accounting needs the App Store
// install plus an active subscription, which the host checks before spawning.
const ACCOUNTANT_ENABLED = process.env.CORTEX_ACCOUNTANT_ENABLED === '1';
if (ACCOUNTANT_ENABLED && process.connected) process.send?.({ type: 'accountant-turn-registration-ready' }, () => {});

// puppeteer 24.x throws ProtocolError when evaluate() runs during a page navigation.
// The framenavigated event fires right after and retries inject(), so it's safe to
// swallow this specific error from the initial inject() call.
const _originalInject = Client.prototype.inject;
Client.prototype.inject = async function patchedInject() {
  try {
    return await _originalInject.call(this);
  } catch (err) {
    if (err?.message?.includes('Execution context was destroyed')) return;
    throw err;
  }
};

// whatsapp-web.js registers an async `framenavigated` listener without a
// rejection handler. A successful QR takeover navigates once more after ready;
// its old execution context can disappear between the listener's frame check
// and `page.evaluate`, which Node 24 otherwise promotes to a process crash.
process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason || '');
  if (/Execution context was destroyed|Cannot find context with specified id/i.test(message)) {
    console.warn(`[${ts()}] WhatsApp navigation replaced a stale page context; continuing.`);
    return;
  }
  console.error('Unhandled WhatsApp worker rejection:', reason);
  process.exitCode = 1;
  setImmediate(() => process.exit(1));
});

// ── Config ──────────────────────────────────────────────
const IGNORE_OWN_MESSAGES = true;
const CLAUDE_BIN = findBin('CLAUDE_BIN', 'claude');
const CODEX_BIN = findBin('CODEX_BIN', 'codex');
// Run the Claude CLI from a dedicated directory so bot transcripts form their
// own project group ("whatsapp-autoreply") instead of mixing in with the
// interactive sessions started from the repo root.
const WHATSAPP_CWD = process.env.CORTEX_WHATSAPP_RUN_DIR || path.join(ROOT, 'whatsapp-autoreply');
fs.mkdirSync(WHATSAPP_CWD, { recursive: true });
const SESSIONS_FILE = process.env.CORTEX_WHATSAPP_SESSIONS_FILE || path.join(ROOT, 'sessions.json');
const SETTINGS_FILE = process.env.CORTEX_WHATSAPP_SETTINGS_FILE || path.join(ROOT, 'settings.json');
const LOG_FILE = process.env.CORTEX_WHATSAPP_EVENT_LOG_FILE || path.join(ROOT, 'bot.log');
const BOT_STATE_FILE = process.env.CORTEX_WHATSAPP_STATE_FILE || path.join(ROOT, '.bot-state.json');
const BOT_QR_FILE = process.env.CORTEX_WHATSAPP_QR_FILE || path.join(ROOT, '.bot-qr.txt');
const OUTBOUND_ROOT = process.env.CORTEX_WHATSAPP_OUTBOUND_ROOT || ROOT;
// Configurable via the sidebar's WhatsApp persona field (settings.json ->
// whatsappSystemPrompt); this is only the fallback for a fresh/blank settings.json.
const DEFAULT_SYSTEM_PROMPT = 'You are a friendly and helpful support assistant responding to WhatsApp messages on behalf of the account owner. Be concise, warm, and professional. Reply in the same language the user writes in.';
// Codex can take longer than a short chat turn while it initializes skills or
// resumes a session. Avoid terminating a valid accountant response mid-turn.
const CODEX_EXEC_TIMEOUT_MS = Number(process.env.CODEX_EXEC_TIMEOUT_MS || 120000);

// Quick messages from one person become one turn after this quiet gap.
// CORTEX_AUTOREPLY_BATCH_MS=0 turns batching off. The per-contact reply cap is
// the owner's setting (whatsappMaxReplies / whatsappReplyWindowMinutes).
const AUTO_REPLY_BATCH_MS = process.env.CORTEX_AUTOREPLY_BATCH_MS ? Number(process.env.CORTEX_AUTOREPLY_BATCH_MS) : 2500;
const hostProvider = createHostProviderClient({ accountId: WHATSAPP_ACCOUNT_ID, timeoutMs: CODEX_EXEC_TIMEOUT_MS + 5000 });

// The owner's blacklist (Cortex settings) holds international digits. A contact
// is matched by the number in its id and, for the newer anonymous ids, by the
// number WhatsApp reports for the contact.
function isBlacklisted(contactId, contactNumber, list) {
  if (!Array.isArray(list) || !list.length) return false;
  const fromId = /^(\d+)@c\.us$/.exec(contactId);
  return (fromId && list.includes(fromId[1])) || (!!contactNumber && list.includes(contactNumber));
}
// The allowlist uses the same stored form, so one matcher serves both lists.
// With reply mode "all" (the default) everyone is answered.
function isAllowed(contactId, contactNumber, settings) {
  if (settings.replyMode !== 'only') return true;
  return isBlacklisted(contactId, contactNumber, settings.allowlist);
}
// ────────────────────────────────────────────────────────

const { writeBotState, logEvent, setReadExtras } = createStateWriter({
  stateFile: BOT_STATE_FILE,
  eventLogFile: LOG_FILE,
});

writeBotState('loading');

const settingsReader = createSettingsReader({
  settingsFile: SETTINGS_FILE,
  sessionsFile: SESSIONS_FILE,
  promptKey: 'whatsappSystemPrompt',
  providersKey: 'autoReplyProviders',
  defaultPrompt: DEFAULT_SYSTEM_PROMPT,
  blacklistKey: 'whatsappBlacklist',
  replyModeKey: 'whatsappReplyMode',
  allowlistKey: 'whatsappAllowlist',
  maxRepliesKey: 'whatsappMaxReplies',
  replyWindowKey: 'whatsappReplyWindowMinutes',
  fullAccessKey: 'whatsappAutoReplyFullAccess',
});
const { loadSettings, resolveProvider } = settingsReader;

const { askEngine, writeAgentsMd } = createEngine({
  root: ROOT,
  cwd: WHATSAPP_CWD,
  claudeBin: CLAUDE_BIN,
  codexBin: CODEX_BIN,
  codexTimeoutMs: CODEX_EXEC_TIMEOUT_MS,
  sessions: settingsReader,
  logEvent,
  onContactTurnStart: (key) => process.send?.({ type: 'contact-turn-started', accountId: WHATSAPP_ACCOUNT_ID, key }),
  onContactTurnEnd: (key) => process.send?.({ type: 'contact-turn-ended', accountId: WHATSAPP_ACCOUNT_ID, key }),
  hostProvider,
});

writeAgentsMd(DEFAULT_SYSTEM_PROMPT);

const accountantConfigLoader = createAccountantConfigLoader({
  whatsappCwd: WHATSAPP_CWD,
  accountantSkillSource: process.env.CORTEX_ACCOUNTANT_SKILL_FILE,
  logEvent,
});
if (ACCOUNTANT_ENABLED) {
  setReadExtras(() => accountantConfigLoader.getStateExtra());
  accountantConfigLoader.load();
}
writeBotState('loading');

const AUTH_DATA_PATH = process.env.CORTEX_WHATSAPP_AUTH_DIR || path.join(ROOT, '.wwebjs_auth');

// whatsapp-web.js launches a dedicated Chromium against this user-data-dir. If a
// previous run was killed before its browser shut down (e.g. the bot node process
// was SIGKILLed), that Chromium can stay alive holding Chromium's SingletonLock —
// and the next launch then fails to acquire the profile, so client.initialize()
// rejects and the bot exits right after start. On startup, drop a SingletonLock
// whose owning process is no longer alive so a fresh start isn't wedged by a dead
// instance. Only the lock left by a *live* process is preserved (bot-manager
// already guards against running two bots at once).
function clearStaleChromeLock() {
  // LocalAuth with no clientId stores the Chromium profile under <dataPath>/session.
  const lockPath = path.join(AUTH_DATA_PATH, 'session', 'SingletonLock');
  let target;
  try {
    target = fs.readlinkSync(lockPath); // e.g. "Hostname.lan-12345"
  } catch {
    return; // no lock (or not a symlink) — nothing to clear
  }
  const pid = Number(target.split('-').pop());
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0); // throws ESRCH if the process is gone
      return; // owner still alive — leave the lock alone
    } catch (err) {
      if (err.code === 'EPERM') return; // alive but not ours — don't touch it
    }
  }
  for (const name of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
    try { fs.unlinkSync(path.join(AUTH_DATA_PATH, 'session', name)); } catch { /* already gone */ }
  }
  console.log(`[${ts()}] 🧹 Cleared a stale Chromium lock from a previous run`);
}

clearStaleChromeLock();

const { askCompanyEngine, withCompanyTurn } = createCompanyEngine({
  root: ROOT,
  sessionsFile: SESSIONS_FILE,
  claudeBin: CLAUDE_BIN,
  codexBin: CODEX_BIN,
  codexTimeoutMs: CODEX_EXEC_TIMEOUT_MS,
  accountId: WHATSAPP_ACCOUNT_ID,
  logEvent,
  hostProvider,
});

const ACCOUNTANT_API_BASE_URL = (process.env.CORTEX_APP_URL || process.env.CORTEX_API_URL
  || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');

async function syncRecordedReceiptToGoogleDrive(company, recorded) {
  const response = await fetch(`${ACCOUNTANT_API_BASE_URL}/api/accountant/google-drive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companySlug: company.slug,
      receiptFile: recorded.recordedFile,
      accountId: WHATSAPP_ACCOUNT_ID,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.result?.ok || payload.result?.report?.ok === false) {
    throw new Error(payload.result?.report?.error || payload.result?.error || payload.error || 'Google Drive receipt sync failed.');
  }
  return payload.result;
}

const inbound = createInboundGuard({ root: WHATSAPP_CWD, account: WHATSAPP_ACCOUNT_ID, logEvent });
const { handleCompanyMessage } = createCompanyMessageHandler({
  inbound,
  askCompanyEngine,
  loadSettings,
  logEvent,
  syncRecordedReceipt: syncRecordedReceiptToGoogleDrive,
});

// whatsapp-web.js waits this long for WhatsApp Web's socket to leave OPENING /
// PAIRING (and for the page to load) before giving up. The 30 s default is too
// short on a slow connection or while a fresh profile downloads WhatsApp Web, and
// the failure looked like a crash. Retried below before it is reported.
const AUTH_TIMEOUT_MS = 90_000;
const MAX_INIT_RETRIES = 2;

const client = new Client({
  authTimeoutMs: AUTH_TIMEOUT_MS,
  authStrategy: new LocalAuth({ dataPath: AUTH_DATA_PATH }),
  // Don't pin a hard-coded webVersion. We used to pin 2.3000.1015901307 via the
  // wppconnect remote cache, but that HTML was pruned from the repo and now 404s.
  // A dead remote pin loads the QR fine (that's WhatsApp's own flow) but breaks the
  // injected message-handling wiring, so the 'message' event never fires and
  // auto-reply silently stops. Falling back to whatsapp-web.js's default
  // (webVersionCache { type: 'local' }) loads the live WhatsApp Web and caches it
  // locally, which self-updates instead of depending on a single pinned file.
  puppeteer: {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  },
});

let whatsappReady = false;

async function observeWhatsAppGroups(source) {
  try {
    // `client.getChats()` serializes every group and refreshes each group's
    // metadata. That can block indefinitely on a slow WhatsApp Web sync even
    // though Accountant needs only the already-cached ID and title. Read those
    // two fields directly from the loaded Chat collection instead.
    const groups = await client.pupPage.evaluate(() => {
      const collections = window.require('WAWebCollections');
      const { Chat, Contact } = collections;
      const groupMetadata = collections.GroupMetadata || collections.WAWebGroupMetadataCollection;
      const chats = Chat.getModelsArray();
      const readParticipants = (chat) => {
        const serializedMetadata = chat.groupMetadata?.serialize?.();
        if (Array.isArray(serializedMetadata?.participants)) return serializedMetadata.participants;
        const participants = chat.groupMetadata?.participants;
        if (Array.isArray(participants)) return participants;
        if (typeof participants?.serialize === 'function') return participants.serialize();
        if (typeof participants?.getModelsArray === 'function') return participants.getModelsArray();
        return [];
      };
      const withTimeout = (promise, timeoutMs) => Promise.race([
        promise,
        new Promise((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
      return Promise.all(chats.map(async (chat) => {
        const groupId = chat?.id?._serialized;
        if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return null;
        let participants = readParticipants(chat);
        if (!participants.length) {
          try {
            const groupWid = window.require('WAWebWidFactory').createWid(groupId);
            await withTimeout(groupMetadata.update(groupWid), 6_000);
          } catch {
            // The cached title/id remain usable when WhatsApp cannot refresh a group.
          }
          participants = readParticipants(chat);
        }
        const members = participants.flatMap((participant) => {
            const memberWid = participant?.id;
            const memberId = memberWid?._serialized;
            const phoneWid = memberWid?.server === 'lid'
              ? window.require('WAWebApiContact').getPhoneNumber(memberWid) || memberWid
              : memberWid;
            const phoneId = phoneWid?._serialized || memberId;
            const contact = phoneId ? Contact.get(phoneId) || Contact.get(memberId) : null;
            const contactData = contact?.serialize?.() || {};
            const rawPhone = contactData.phoneNumber?._serialized
              || contactData.phoneNumber
              || contact?.phoneNumber?._serialized
              || contact?.phoneNumber
              || phoneId;
            const phone = String(rawPhone || '').replace(/@[^@]+$/, '').replace(/\D/g, '');
            if (!/^\d{5,15}$/.test(phone)) return [];
            const name = contactData.pushname || contactData.name || contactData.shortName || contactData.formattedName || phone;
            return [{ phone, name: String(name).trim() || phone }];
          });
        return {
          groupId,
          name: typeof chat.formattedTitle === 'string'
            ? chat.formattedTitle
            : typeof chat.name === 'string'
              ? chat.name
              : '',
          members,
        };
      })).then((entries) => entries.filter(Boolean));
    });
    for (const group of groups) {
      logEvent('group_observed', {
        groupId: group.groupId,
        name: group.name,
        members: group.members,
        source,
      });
    }
    const groupCount = groups.length;
    logEvent('groups_refreshed', { groupCount, source });
    return groupCount;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logEvent('groups_refresh_failed', { source, error });
    throw new Error(error);
  }
}

let loggingOut = false;

// Sends one message to a number that has not written first. The host has
// already validated and normalized the number and shown the owner an approval.
async function sendDirectMessage(recipient, text) {
  const digits = recipient && recipient.kind === 'phone' ? String(recipient.value || '') : '';
  if (!/^\d{8,15}$/.test(digits)) return { ok: false, code: 'invalid_recipient', error: 'The recipient is not a valid phone number.' };
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) return { ok: false, code: 'invalid_text', error: 'The message must be 1-4000 characters.' };
  const numberId = await client.getNumberId(digits);
  if (!numberId) return { ok: false, code: 'not_on_whatsapp', error: `+${digits} is not registered on WhatsApp.` };
  const contactId = numberId._serialized;
  await client.sendMessage(contactId, text);
  try { recordOutbound(ROOT, contactId, text); } catch { /* the reply just arrives without context */ }
  logEvent('outbound_sent', { contactId, body: text });
  return { ok: true, contactId };
}

if (typeof process.send === 'function') {
  process.on('message', async (message) => {
    if (message?.type === 'cortex-stop') {
      void shutdown('Cortex');
      return;
    }
    if (message?.type === 'cortex-logout' && typeof message.requestId === 'string') {
      // Unlink this device from the phone (Linked devices) and delete the local
      // session, so the next start shows a QR for a different account.
      const requestId = message.requestId;
      if (!whatsappReady) {
        process.send?.({
          type: 'whatsapp-logout-result',
          requestId,
          ok: false,
          error: 'WhatsApp is not connected, so it cannot be unlinked from the phone.',
        });
        return;
      }
      loggingOut = true;
      try {
        await client.logout();
      } catch (err) {
        loggingOut = false;
        process.send?.({
          type: 'whatsapp-logout-result',
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      process.send?.({ type: 'whatsapp-logout-result', requestId, ok: true });
      void shutdown('Cortex logout');
      return;
    }
    if (message?.type === 'cortex-send' && typeof message.requestId === 'string') {
      const requestId = message.requestId;
      const answer = (result) => process.send?.({ type: 'messenger-send-result', requestId, ...result });
      if (!whatsappReady) {
        answer({ ok: false, code: 'not_connected', error: 'WhatsApp is not connected.' });
        return;
      }
      try {
        answer(await sendDirectMessage(message.recipient, message.text));
      } catch (err) {
        answer({ ok: false, code: 'send_failed', error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    if (!message || message.type !== 'accountant-refresh-groups' || typeof message.requestId !== 'string') return;
    const requestId = message.requestId;
    if (!ACCOUNTANT_ENABLED) {
      process.send?.({
        type: 'accountant-groups-refreshed',
        requestId,
        ok: false,
        error: 'Accountant is not enabled for this WhatsApp account. Stop and start it again after checking the subscription.',
      });
      return;
    }
    if (!whatsappReady) {
      process.send?.({
        type: 'accountant-groups-refreshed',
        requestId,
        ok: false,
        error: 'WhatsApp is not connected yet.',
      });
      return;
    }
    try {
      const groupCount = await observeWhatsAppGroups('settings_refresh');
      process.send?.({ type: 'accountant-groups-refreshed', requestId, ok: true, groupCount });
    } catch (err) {
      process.send?.({
        type: 'accountant-groups-refreshed',
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

const reminderScheduler = createReminderScheduler({
  root: process.env.CORTEX_WHATSAPP_ACCOUNT_ROOT || ROOT,
  client,
  loadConfig: () => accountantConfigLoader.load(),
  askCompanyEngine,
  loadSettings,
  logEvent,
});

client.on('qr', (qr) => {
  console.log('\n📱 Scan this QR code with WhatsApp on your phone:');
  console.log('   (Open WhatsApp > Settings > Linked Devices > Link a Device)\n');
  qrcode.generate(qr, { small: true });
  try { fs.writeFileSync(BOT_QR_FILE, qr); } catch { /* non-fatal */ }
  writeBotState('qr');
});

client.on('authenticated', () => {
  console.log('✅ Authenticated successfully');
  try { fs.unlinkSync(BOT_QR_FILE); } catch { /* already gone */ }
  writeBotState('authenticated');
});

let highestLoadingPercent = 0;
client.on('loading_screen', (percent) => {
  if (whatsappReady) return;
  const value = Math.max(
    highestLoadingPercent,
    Math.min(100, Math.max(0, Math.round(Number(percent) || 0))),
  );
  highestLoadingPercent = value;
  writeBotState('syncing', { percent: value });
});

client.on('auth_failure', (msg) => {
  console.error('❌ Authentication failed:', msg);
  whatsappReady = false;
  writeBotState('auth_failure');
});

client.on('ready', () => {
  console.log('🟢 WhatsApp Claude bot is running!');
  console.log('   Press Ctrl+C to stop.\n');
  try { fs.unlinkSync(BOT_QR_FILE); } catch { /* already gone */ }
  whatsappReady = true;
  writeBotState('ready');
  // Cortex picks a signed-in auto-reply provider on the first start.
  // A profile directory exists after any start; this marks that an account actually
  // finished linking, which the Account panel and the logout tool rely on.
  try { fs.writeFileSync(path.join(AUTH_DATA_PATH, '.account-linked'), new Date().toISOString()); } catch { /* best effort */ }
  const linkedNumber = String(client.info?.wid?.user || '').replace(/\D/g, '');
  process.send?.({ type: 'whatsapp-ready', accountId: WHATSAPP_ACCOUNT_ID, linkedNumber });
  if (!ACCOUNTANT_ENABLED) return;
  accountantConfigLoader.load();
  reminderScheduler.setReady(true);
  void observeWhatsAppGroups('ready')
    .then((groupCount) => console.log(`[${ts()}] 👥 Observed ${groupCount} WhatsApp group${groupCount === 1 ? '' : 's'}`))
    .catch((err) => console.error(`[${ts()}] ⚠️  Could not observe WhatsApp groups:`, err.message));
});

// whatsapp-web.js emits the linked account's own messages through
// `message_create`, then intentionally excludes them from `message`. Keep this
// owner-only onboarding command here so a command sent from the linked phone is
// observable without allowing other group participants to trigger it.
client.on('message_create', async (message) => {
  if (!message.fromMe || message.isStatus || message.body?.trim() !== '!groupid') return;

  try {
    const chat = await message.getChat();
    if (!chat.isGroup) return;

    const groupId = chat.id._serialized;
    await chat.sendMessage(`Group ID: ${groupId}`);
    logEvent('group_id_reply_sent', { groupId, name: chat.name || '' });
  } catch (err) {
    console.error(`[${ts()}]    ⚠️  Failed to reply with the group id:`, err.message);
    logEvent('group_id_reply_failed', { error: err.message });
  }
});

client.on('message', async (message) => {
  // whatsapp-web.js's getChat()/getContact() run a puppeteer evaluate() against
  // the WhatsApp Web page, which can throw transiently (e.g. a page reload
  // racing the call — the same class of error the inject() patch above already
  // works around). This handler runs detached from any caller, so an unhandled
  // rejection here would otherwise hit Node's default handler and take the
  // whole bot process down instead of just dropping the one message.
  try {
    if (message.isStatus) return;
    if (IGNORE_OWN_MESSAGES && message.fromMe) return;

    if (message.from?.endsWith('@g.us')) {
      if (!ACCOUNTANT_ENABLED) return;
      const delivery = captureDelivery(message);
      // The id routes the message; the chat only adds a display name. getChat()
      // is an evaluate() into WhatsApp Web that can fail for groups, and that
      // must not drop an accounting message.
      let chat = null;
      try {
        chat = await message.getChat();
      } catch (err) {
        console.error(`[${ts()}]    ⚠️  Could not load the group chat, using its id:`, err.message);
      }
      const groupId = chat?.id?._serialized || message.from;
      const config = accountantConfigLoader.load();
      const company = config.companyForGroup(groupId);
      if (!company) {
        logEvent('group_ignored', { groupId, name: chat?.name || '' });
        return;
      }
      // Accountant processing is intentionally reachable only through configured
      // groups. DMs can never enter this path; the legacy DM assistant stays below.
      // Not awaited: waking a Reflex must never delay the accounting reply.
      const author = String(message.author || '');
      void (async () => reportReflexEvent(reflexRequest, {
        event: 'whatsapp-group',
        phone: author.endsWith('@lid') ? await phoneForLid(author).catch(() => '') : author.split(/[@:]/)[0].replace(/\D/g, ''),
        name: message._data?.notifyName || '',
        text: message.body || '',
      }))();
      await withCompanyTurn(company, async () => {
        const isMentioned = company.respondToMentions === true && await messageMentionsLinkedAccount(message);
        await handleCompanyMessage(company, chat, message, { isMentioned, delivery });
      });
      return;
    }
    // WhatsApp keys sessions.json by its raw `<number>@c.us` id, which
    // contactKey preserves exactly; other platforms are namespaced so their
    // ids cannot collide with these.
    const rawContactId = String(message.author || message.from || '');
    const contactId = contactKey('whatsapp', rawContactId, WHATSAPP_ACCOUNT_ID);

    // getContact() is a nicer display name than the raw id, but it's still an
    // evaluate() against WhatsApp Web's internal store and can throw the same
    // way. Don't let a failure here drop the message — fall back to the id.
    let name = contactId;
    let contactNumber = '';
    try {
      const contact = await message.getContact();
      contactNumber = String(contact.number || '').replace(/\D/g, '');
      name = contact.pushname || contact.number || name;
    } catch (err) {
      console.error(`[${ts()}]    ⚠️  Could not resolve contact name, using id:`, err.message);
    }
    // For an anonymous `@lid` id, `contact.number` is the lid itself, not a
    // phone number, so the owner's lists (phone digits) would never match.
    if (rawContactId.endsWith('@lid')) contactNumber = await phoneForLid(rawContactId) || '';

    const settings = loadSettings();
    if (isBlacklisted(rawContactId, contactNumber, settings.blacklist)) {
      console.log(`[${ts()}] 🚫 Ignored (blacklisted): ${name} (${contactId})`);
      logEvent('skipped', { reason: 'blacklisted', contactId, name });
      return;
    }

    if (!isAllowed(rawContactId, contactNumber, settings)) {
      console.log(`[${ts()}] ⏭️  Ignored (not on the reply list): ${name} (${contactId})`);
      logEvent('skipped', { reason: 'not_allowlisted', contactId, name });
      return;
    }

    if (!message.body || !message.body.trim()) {
      console.log(`[${ts()}]    Auto-reply skipped for an empty message.`);
      logEvent('skipped', { reason: 'empty_message', contactId, name });
      return;
    }

    // A Reflex command is handled as a command, not also as an event.
    if (!parseReflexCommand(message.body, reflexPending.has(contactId))) {
      void reportReflexEvent(reflexRequest, { event: 'whatsapp-message', phone: contactNumber, name, text: message.body });
    }
    replyBatcher.push(contactId, { message, name, body: message.body, phone: contactNumber });
  } catch (err) {
    console.error(`[${ts()}]    ⚠️  Failed to process incoming message:`, err.message);
    logEvent('skipped', { reason: 'processing_error', error: err.message });
  }
});

const replyLimiter = createReplyLimiter();
// Runs asked for in plain words, waiting for the owner's yes.
const reflexPending = new Map();
const reflexRequest = createReflexClient({ file: process.env.CORTEX_REFLEX_ENDPOINT_FILE || '' });

// One turn for everything a contact sent during the batch gap; the reply quotes
// their latest message. Settings and provider are read at this point, so a
// toggle made while the batch waited still applies.
async function answerBatch(contactId, items) {
  const last = items[items.length - 1];
  const { name } = last;
  const body = items.map((item) => item.body).join('\n');
  const settings = loadSettings();
  const command = parseReflexBatch(items.map((item) => item.body), reflexPending.has(contactId));
  // Anything but the yes drops a waiting run.
  if (!command?.confirm) reflexPending.delete(contactId);
  const provider = resolveProvider(contactId, settings, logEvent);
  if (!provider && !command) {
    console.log(`[${ts()}]    Auto-reply is off for all providers. Message ignored.`);
    logEvent('skipped', { reason: 'auto_reply_off', contactId, name });
    return;
  }

  const allowance = replyLimiter.tryAcquire(contactId, settings.replyLimit);
  if (!allowance.ok) {
    if (allowance.firstBlock) {
      console.log(`[${ts()}] ⏸️  Reply limit reached for ${name} (${contactId}): ${allowance.max} per ${Math.round(allowance.windowMs / 60000)} min`);
    }
    logEvent('skipped', { reason: 'rate_limited', contactId, name, retryInMs: allowance.retryInMs });
    return;
  }

  const messageKeys = items.map(item => item.ticket.key).filter(Boolean);
  if (items.length > 1) logEvent('batched', { contactId, name, count: items.length, messageKeys });
  const phone = items.map((item) => item.phone).find(Boolean) || '';
  for (const item of items) item.ticket.seal();
  let reply, fallback = false;
  try {
    if (command) reply = await handleReflexCommand({
      command, phone, request: reflexRequest, contact: contactId, text: body, pending: reflexPending,
    });
    if (!reply && !provider) return;
    reply ||= await askEngine(contactId, name, withOutboundNote(OUTBOUND_ROOT, contactId, body), settings, provider, { phone });
  } catch (err) {
    logEvent('reply_failed', { contactId, name, body, messageKeys, stage: 'engine', error: err.message });
    fallback = true;
    reply = 'Sorry, I could not process your message right now.';
  }
  // A rejected send can mean a lost acknowledgement. Never send a second
  // message (including the provider fallback) in response to that failure.
  let sentKey;
  try {
    sentKey = messageKey(messageId((await last.message.reply(reply)) || {})) || undefined;
  } catch (err) {
    logEvent('reply_failed', { contactId, name, messageKeys, stage: 'send_unknown', error: err.message });
    return 'send_unknown';
  }
  logEvent('reply_sent', { contactId, name, body, reply, messageKeys, fallback, sentKey });
  return fallback ? 'fallback' : 'sent';
}

const replyBatcher = createDirectInbox({ guard: inbound, delayMs: AUTO_REPLY_BATCH_MS, answerBatch });

async function messageMentionsLinkedAccount(message) {
  const botId = client.info?.wid?._serialized || '';
  if (!botId) return false;
  const matchesBot = (value) => normalizeWhatsAppId(value) === normalizeWhatsAppId(botId);
  const ids = (Array.isArray(message.mentionedIds) ? message.mentionedIds : []).map((id) => String(id?._serialized || id));
  if (ids.some(matchesBot)) return true;
  // Groups often mention by the anonymous @lid id, which only maps back to the
  // bot's phone number through WhatsApp Web.
  for (const id of ids.filter((value) => value.endsWith('@lid'))) {
    if (matchesBot(await phoneForLid(id))) return true;
  }
  if (typeof message.getMentions !== 'function') return false;
  try {
    const mentions = await message.getMentions();
    return mentions.some((contact) => [contact?.id?._serialized, contact?.number].some((value) => value && matchesBot(value)));
  } catch {
    return false;
  }
}

// WhatsApp's anonymous `<n>@lid` ids hide the phone number; WhatsApp Web can
// still map a lid the account has talked to back to it. Cached per id.
const lidPhones = new Map();
async function phoneForLid(lid) {
  if (lidPhones.has(lid)) return lidPhones.get(lid);
  let phone = '';
  try {
    if (typeof client.getContactLidAndPhone === 'function') {
      const [entry] = await client.getContactLidAndPhone([lid]);
      phone = String(entry?.pn || '').replace(/@.*$/, '').replace(/\D/g, '');
    }
  } catch (err) {
    console.error(`[${ts()}]    ⚠️  Could not resolve the phone number of ${lid}:`, err.message);
  }
  if (phone) lidPhones.set(lid, phone);
  return phone;
}

function normalizeWhatsAppId(value) {
  return String(value || '').replace(/@[^@]+$/, '').replace(/\D/g, '');
}

client.on('disconnected', (reason) => {
  console.log('🔴 Client disconnected:', reason);
  // A logout the user asked for ends this way; the logout handler finishes the
  // shutdown and reports success, so it must not look like a crash.
  if (loggingOut) return;
  whatsappReady = false;
  reminderScheduler.setReady(false);
  reminderScheduler.stop();
  // The user removed this device from the phone (Linked devices / log out).
  // The saved session is dead, so this is a planned stop, not a crash: tell the
  // host, which deletes the session so the next Start shows a fresh QR.
  if (String(reason).toUpperCase() === 'LOGOUT') {
    writeBotState('stopped');
    const finish = () => process.exit(0);
    const guard = setTimeout(finish, 5000);
    guard.unref();
    client.destroy().catch(() => { /* best-effort */ }).finally(() => {
      if (typeof process.send === 'function') process.send({ type: 'whatsapp-signed-out' }, finish);
      else finish();
    });
    return;
  }
  writeBotState('disconnected');
  process.exit(1);
});

// bot-manager stops the bot with SIGTERM. Tear the Chromium browser down before
// exiting so it can't be orphaned and hold the profile lock (which would wedge the
// next start). client.destroy() is best-effort and time-boxed — we exit regardless
// so a hung browser can't block shutdown.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[${ts()}] 🛑 Received ${signal}, shutting down…`);
  writeBotState('stopped');
  const forceExit = setTimeout(() => process.exit(0), 5000);
  forceExit.unref();
  reminderScheduler.setReady(false);
  reminderScheduler.stop();
  try {
    await client.destroy();
  } catch { /* best-effort */ }
  clearTimeout(forceExit);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// An orphaned sidecar keeps WhatsApp Web linked and replying with no UI left to
// stop it, and holds the LocalAuth profile lock. See bot/shared/orphan-guard.js.
guardAgainstOrphaning({ onOrphaned: () => { void shutdown('orphan guard'); } });

// Tell the app why startup failed so the panel shows the reason instead of a
// generic "stopped unexpectedly", then exit.
function failStartup(message) {
  console.error(`❌ ${message}`);
  if (typeof process.send !== 'function') process.exit(1);
  process.send({ type: 'startup-error', message }, () => process.exit(1));
}

(async () => {
  try {
    await ensureChromeReady({
      log: (line) => console.log(`[${ts()}] ${line}`),
      // The panel shows this notice while the download runs.
      onRepair: (phase) => writeBotState('loading', phase === 'started'
        ? { notice: 'Reinstalling WhatsApp\'s built-in Chrome (about 150 MB). This can take a few minutes…' }
        : {}),
    });
  } catch (err) {
    failStartup(err instanceof ChromeSetupError ? err.message : `WhatsApp could not check its built-in Chrome: ${err.message}`);
    return;
  }
  if (shuttingDown) return;
  const loginPage = watchLoginPage(client, { log: (line) => console.log(`[${ts()}] ${line}`) });
  client.once('ready', () => loginPage.stop());
  const isTransientInitError = (err) => /Waiting failed|auth timeout|Navigation timeout|net::ERR_/i.test(String(err?.message || err));
  const initialize = (attempt) => client.initialize().catch(async (err) => {
    // On WhatsApp Web's /login/ page whatsapp-web.js times out waiting for a
    // socket that page never creates. The QR is already shown from the page
    // itself, and the scan re-injects through whatsapp-web.js's navigation
    // handler, so keep running instead of exiting.
    if (loginPage.isOnLoginPage()) {
      console.log(`[${ts()}] Waiting for the QR scan on WhatsApp Web's login page.`);
      return;
    }
    if (shuttingDown) return;
    if (isTransientInitError(err) && attempt < MAX_INIT_RETRIES) {
      console.log(`[${ts()}] WhatsApp Web is slow to connect (${err?.message || err}); retrying ${attempt + 1}/${MAX_INIT_RETRIES}…`);
      writeBotState('loading', { notice: 'WhatsApp Web is slow to connect. Retrying…' });
      try { await client.destroy(); } catch { /* the next attempt starts a fresh browser */ }
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (shuttingDown) return;
      return initialize(attempt + 1);
    }
    console.error('❌ Failed to initialize WhatsApp client:', err?.message || err);
    failStartup(isTransientInitError(err)
      ? 'WhatsApp Web could not connect in time. Check your internet connection, then press Play again.'
      : `WhatsApp could not start: ${String(err?.message || err).slice(0, 200)}`);
  });
  // Its own file: stanza traffic would bury the event log the UI tails.
  attachSocketLog(client, {
    file: process.env.CORTEX_WHATSAPP_SOCKET_LOG_FILE || LOG_FILE.replace(/(\.log)?$/, '.socket.log'),
    onError: (err) => console.error(`[${ts()}]    ⚠️  Could not write the socket log:`, err.message),
  });
  initialize(0);
})();
