const object = (properties = {}, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const flags = (description) => ({
  type: 'object', additionalProperties: false, minProperties: 1, description,
  properties: { claude: { type: 'boolean' }, codex: { type: 'boolean' }, local: { type: 'boolean' } },
});
const messengerFlags = (description) => ({
  type: 'object', additionalProperties: false, minProperties: 1, description,
  properties: { claude: { type: 'boolean' }, codex: { type: 'boolean' } },
});
const whatsappFlags = (description) => ({
  type: 'object', additionalProperties: false, minProperties: 1, description,
  properties: { claude: { type: 'boolean' }, codex: { type: 'boolean' }, grok: { type: 'boolean' }, antigravity: { type: 'boolean' }, meta: { type: 'boolean', description: 'Muse Code subscription.' } },
});
const contactKey = { type: 'string', maxLength: 128, pattern: '^(?:[0-9]+@(?:c\\.us|lid)|whatsapp:wa_[a-f0-9]{24}:[0-9]+@(?:c\\.us|lid))$', description: 'Contact key from whatsapp_contacts_list.' };
const waProvider = { type: 'string', enum: ['claude', 'codex', 'grok', 'antigravity', 'meta'] };
const tool = (name, description, properties = {}, required = [], write = false, destructive = false, openWorld = false) => ({
  name,
  description,
  inputSchema: object(properties, required),
  annotations: { readOnlyHint: !write, destructiveHint: destructive, idempotentHint: !write, openWorldHint: openWorld },
});
const lines = { lines: { type: 'integer', minimum: 1, maximum: 200, description: 'How many trailing log lines to read; default 80.' } };
const account = { accountId: { type: 'string', pattern: '^(legacy-default|wa_[a-f0-9]{24})$', description: 'WhatsApp account id from accountant_status; omit for Personal.' } };

// WhatsApp auto-reply, Telegram auto-reply, Cortex Reflex and the Accountant
// are set up from panels in the Cortex window. These tools let an agent do the
// same steps. The ones that can message people, register the account email or
// move data to Google first show a one-shot approval card in the chat.
const BASE_TOOLS = [
  tool('whatsapp_status', 'Read WhatsApp auto-reply: whether it runs, its state (qr, ready, ...), which providers are signed in and enabled, the system prompt, and the next setup step. Start here when the user asks about WhatsApp.'),
  tool('whatsapp_logs', 'Read the tail of the WhatsApp worker log to diagnose a failed start or a missing reply.', lines),
  tool('whatsapp_set_running', 'Start or stop WhatsApp auto-reply. Starting asks the user to approve on a card, then reports the state reached; a QR scan stays with the user in the Cortex panel. Only for the user\'s explicit request.', {
    running: { type: 'boolean' },
  }, ['running'], true),
  tool('whatsapp_contacts_list', 'List the people WhatsApp auto-reply has talked to (and ones prepared ahead of time) for one account: key, name, provider, active session id, whether they have their own persona (with a short preview). Up to 100.', {}, [], false),
  tool('whatsapp_contact_persona_get', 'Read the full persona of one contact (empty means they use the shared persona).', { ...account, key: contactKey }, ['key']),
  tool('whatsapp_contact_add', 'Prepare a contact folder for a phone number before they write, so a persona can be set first. Sends no message. Numbers may be written +84…, 84… or with a national leading 0 (country from countryCode, else this computer\'s time zone).', {
    ...account, phone: { type: 'string', minLength: 1, maxLength: 32 }, countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$' },
  }, ['phone'], true),
  tool('whatsapp_contact_persona_set', 'Set one contact\'s own persona (max 4000 characters; replaces the shared persona for them) or clear it with an empty string. It changes how auto-reply talks to that person, so the user approves the text on a card.', {
    ...account, key: contactKey, persona: { type: 'string', maxLength: 4000 },
  }, ['key', 'persona'], true),
  tool('whatsapp_conversation_list', 'List the stored conversations of a contact for their current provider (or one you name): session id, title, whether it is active or the previous one.', {
    ...account, key: contactKey, provider: waProvider,
  }, ['key']),
  tool('whatsapp_conversation_select', 'Make a stored conversation the one auto-reply continues for this contact. Pass the contact\'s current activeSessionId as expectedSessionId so a change made meanwhile is refused. The provider must be signed in and the contact not replying. Needs approval.', {
    ...account, key: contactKey, provider: waProvider, sessionId: { type: 'string', minLength: 1, maxLength: 256 }, expectedSessionId: { type: 'string', minLength: 1, maxLength: 256 },
  }, ['key', 'provider', 'sessionId'], true),
  tool('whatsapp_conversation_new', 'Queue a fresh conversation with a provider for this contact\'s next message; the current one stays available as the previous conversation. Needs approval.', {
    ...account, key: contactKey, provider: waProvider,
  }, ['key', 'provider'], true),
  tool('whatsapp_accounts_list', 'List the WhatsApp accounts (numbers) Cortex manages: id, label, linked number, whether linked and running. Personal is "legacy-default". Pass an id as accountId to the other whatsapp_* and accountant_* tools.'),
  tool('whatsapp_account_add', 'Add another WhatsApp account and start linking it: a QR code appears in the Cortex window for the user to scan with that phone. Needs approval. Only when the user asks to connect another number.', {
    label: { type: 'string', minLength: 1, maxLength: 60, description: 'Optional display name.' },
  }, [], true),
  tool('whatsapp_account_rename', 'Rename a WhatsApp account (display label only).', {
    ...account, label: { type: 'string', minLength: 1, maxLength: 60 },
  }, ['accountId', 'label'], true),
  tool('whatsapp_account_remove', 'Remove an additional WhatsApp account: logs it out, deletes its saved session and its settings. Personal cannot be removed. Only for the user\'s explicit request; needs approval and cannot be undone.', {
    ...account,
  }, ['accountId'], true, true),
  tool('whatsapp_refresh_groups', 'Ask one running WhatsApp account worker to re-read its groups, so accountant_status lists them. Requires that account to be connected.', account, [], true),
  tool('whatsapp_logout', 'Log out of the linked WhatsApp account so another one can be connected: stops WhatsApp, removes this computer from the phone\'s Linked devices (when connected) and deletes the saved session. Accountant company settings stay; observed groups start fresh for the next account. Only for the user\'s explicit request; needs approval. Afterwards start WhatsApp with whatsapp_set_running and the user scans a new QR.', {}, [], true, true),
  tool('whatsapp_auto_reply_set', 'Choose the default signed-in AI provider (claude, codex, grok, antigravity or meta/Muse; never local or kimi) for new WhatsApp contacts and/or change the system prompt (max 4000 characters). Existing contacts keep their explicit conversation provider. Needs the user\'s approval.', {
    providers: whatsappFlags('Booleans for claude/codex/grok/antigravity/meta (Muse); omitted providers keep their setting.'),
    systemPrompt: { type: 'string', minLength: 1, maxLength: 4000 },
  }, [], true),
  tool('whatsapp_send_message', 'Send one message from the owner\'s WhatsApp account to 1-5 phone numbers who have not written first (a first message, a notification, a reply the owner dictates). Numbers may be written +84…, 84… or with a national leading 0 (the country comes from countryCode, else from this computer\'s time zone: say which you assumed). WhatsApp must be running and connected (whatsapp_status). The user approves the exact numbers and text on a card. Returns per-recipient results; report which were sent and which failed. If the person replies, auto-reply answers and is told what was sent. Do not message anyone the user did not name.', {
    recipients: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string', minLength: 1, maxLength: 64 } },
    text: { type: 'string', minLength: 1, maxLength: 2000 },
    countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$', description: 'Calling code for numbers written with a national leading 0, e.g. 84.' },
  }, ['recipients', 'text'], true, false, true),
  tool('whatsapp_blacklist_set', 'Change the list of WhatsApp numbers auto-reply never answers: add, remove, or set (replace) the whole list. Numbers are normalized to international digits (same countryCode rule as whatsapp_send_message). Needs the user\'s approval; takes effect on the next incoming message, no restart. Read the current list in whatsapp_status.', {
    add: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    remove: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    set: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 64 } },
    countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$' },
  }, [], true),
  tool('whatsapp_reply_scope_set', 'Choose who WhatsApp auto-reply answers: mode "all" (the default, everyone) or "only" (just the people on the allowlist), and/or add, remove or set (replace) the allowlist. Numbers are normalized to international digits (same countryCode rule as whatsapp_send_message). The do-not-reply list still wins. Needs the user\'s approval; takes effect on the next incoming message, no restart. "only" with an empty list answers nobody. Read the current scope in whatsapp_status as replyScope.', {
    mode: { type: 'string', enum: ['all', 'only'] },
    add: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    remove: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    set: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 64 } },
    countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$' },
  }, [], true),
  tool('whatsapp_reply_limit_set', 'Change how often WhatsApp auto-reply answers one person: at most maxReplies replies per person in windowMinutes (default 12 per 10 minutes). Give either or both. Messages over the limit get no reply; this is what stops two auto-replies answering each other forever, so there is no "unlimited". Needs the user\'s approval; takes effect on the next incoming message, no restart. Read the current limit in whatsapp_status as replyLimit.', {
    maxReplies: { type: 'integer', minimum: 1, maximum: 100, description: 'Replies one person can get per window (default 12).' },
    windowMinutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'Window length in minutes (default 10).' },
  }, [], true),
  tool('telegram_status', 'Read Telegram auto-reply: whether it runs, its state, whether api_id/api_hash are stored and the account linked (never the hash), enabled providers, the system prompt, and the next setup step.'),
  tool('telegram_send_message', 'Send one message from the owner\'s Telegram account to 1-5 people: a phone number (+84…), an @username or id:<numeric id> (an id works only for someone the account already knows). Telegram must be running and connected (telegram_status). The user approves the exact recipients and text on a card. A phone number that is not a contact is added to the contacts for the send and removed afterwards. Telegram limits accounts that message strangers, so keep it to people the user expects to hear from. Returns per-recipient results; report which were sent and which failed.', {
    recipients: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string', minLength: 1, maxLength: 64 } },
    text: { type: 'string', minLength: 1, maxLength: 2000 },
    countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$' },
  }, ['recipients', 'text'], true, false, true),
  tool('telegram_blacklist_set', 'Change the list of Telegram people auto-reply never answers: add, remove, or set (replace) the list. Entries are a phone (+1…), an @username or id:<numeric id>. Needs the user\'s approval; takes effect on the next incoming message. Telegram add-ons from before this feature ignore the list until updated. Read the current list in telegram_status.', {
    add: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    remove: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    set: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 64 } },
    countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$' },
  }, [], true),
  tool('telegram_reply_scope_set', 'Choose who Telegram auto-reply answers: mode "all" (the default, everyone) or "only" (just the people on the allowlist), and/or add, remove or set (replace) the allowlist. Entries are a phone (+1 415 555 0132), an @username or id:<numeric id>. Telegram add-ons from before this feature ignore it until updated. The do-not-reply list still wins. Needs the user\'s approval; takes effect on the next incoming message, no restart. "only" with an empty list answers nobody. Read the current scope in telegram_status as replyScope.', {
    mode: { type: 'string', enum: ['all', 'only'] },
    add: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    remove: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', minLength: 1, maxLength: 64 } },
    set: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 64 } },
    countryCode: { type: 'string', pattern: '^\\+?[1-9][0-9]{0,3}$' },
  }, [], true),
  tool('telegram_reply_limit_set', 'Change how often Telegram auto-reply answers one person: at most maxReplies replies per person in windowMinutes (default 12 per 10 minutes). Give either or both. Messages over the limit get no reply; there is no "unlimited". Telegram add-ons from before this feature ignore it until updated. Needs the user\'s approval; takes effect on the next incoming message, no restart. Read the current limit in telegram_status as replyLimit.', {
    maxReplies: { type: 'integer', minimum: 1, maximum: 100, description: 'Replies one person can get per window (default 12).' },
    windowMinutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'Window length in minutes (default 10).' },
  }, [], true),
  tool('telegram_logs', 'Read the tail of the Telegram worker log.', lines),
  tool('telegram_credentials_set', 'Store the owner\'s Telegram api_id and api_hash (from https://my.telegram.org → API development tools) in Cortex\'s owner-only credential file. apiHash may be omitted to keep the stored one. The hash is never returned or logged by Cortex, but this call\'s arguments live in the chat transcript, so only pass a hash the user has handed over. Needs the user\'s approval.', {
    apiId: { type: 'integer', minimum: 1 },
    apiHash: { type: 'string', maxLength: 64, description: '32-character hex string.' },
  }, ['apiId'], true),
  tool('telegram_set_running', 'Start or stop Telegram auto-reply. Starting needs stored credentials and the user\'s approval; the QR scan and any two-step password are entered by the user in the Cortex panel. Only for the user\'s explicit request.', {
    running: { type: 'boolean' },
  }, ['running'], true),
  tool('telegram_auto_reply_set', 'Choose which signed-in AI provider (claude or codex; never local) answers Telegram messages and/or change the system prompt (max 4000 characters). Needs the user\'s approval.', {
    providers: messengerFlags('Booleans for claude/codex; omitted providers keep their setting.'),
    systemPrompt: { type: 'string', minLength: 1, maxLength: 4000 },
  }, [], true),
  tool('telegram_unlink', 'Stop Telegram and forget the stored login, optionally also the api_id/api_hash. Only for the user\'s explicit request; needs approval.', {
    revokeCredentials: { type: 'boolean' },
  }, [], true, true),
  tool('cortex_reflex_status', 'Read Cortex Reflex: whether the subscriber runs, the providers enabled, the account email it registered, the last error and the latest resume event.'),
  tool('cortex_reflex_set', 'Turn Cortex Reflex on or off per provider (claude, codex, local). Turning one on registers the signed-in account email with the Cortex service and needs the user\'s approval; all false stops it.', {
    providers: flags('Booleans per provider; omitted providers keep their setting.'),
  }, ['providers'], true, false, true),
  tool('cortex_reflex_webhook', 'Show the Cortex Reflex webhook the sidebar\'s "copy curl" modal shows: URL, JSON payload (session_id, event_id, the signed-in account email, provider, message) and a ready curl. Without sessionId the session_id is a placeholder. Read-only: nothing is sent. Use cortex_reflex_test to send a real trigger.', {
    provider: { type: 'string', enum: ['claude', 'codex', 'local'] },
    sessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,128}$', description: 'Exact local session id of that provider (see conversation_list).' },
    message: { type: 'string', minLength: 1, maxLength: 2000 },
  }, ['provider']),
  tool('cortex_reflex_session_create', 'Create a new local session to test Cortex Reflex with: runs one short real turn (one word reply) with a signed-in provider in a dedicated Cortex folder. Uses a little provider quota and needs the user\'s approval. Returns an operationId; poll cortex_reflex_session_status.', {
    provider: { type: 'string', enum: ['claude', 'codex', 'local'] },
  }, ['provider'], true),
  tool('cortex_reflex_session_status', 'Read a cortex_reflex_session_create operation from this conversation; waitMs (up to 25000) waits for it. On success it returns the new sessionId.', {
    operationId: { type: 'string', minLength: 8, maxLength: 64 },
    waitMs: { type: 'integer', minimum: 0, maximum: 25000 },
  }, ['operationId']),
  tool('cortex_reflex_test', 'Send one real Cortex Reflex trigger through the hosted webhook for an exact local session; the worker resumes that session and the provider answers (default message: "Reply with the word pong only."). Needs Cortex Reflex running for that provider (cortex_reflex_set) and the user\'s approval. Returns an eventId; follow it with cortex_reflex_test_status.', {
    provider: { type: 'string', enum: ['claude', 'codex', 'local'] },
    sessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,128}$' },
    message: { type: 'string', minLength: 1, maxLength: 2000 },
  }, ['provider', 'sessionId'], true, false, true),
  tool('cortex_reflex_schedule_status', 'List the Cortex schedules that wake the Stimulus session of a Cortex Reflex workspace: taskId, schedule (RRULE), prompt, enabled, next and last run; also eventTriggers, the events that wake each workspace. Read-only.'),
  tool('cortex_reflex_schedule_set', 'Create, change or remove a Cortex schedule on the Stimulus session of a Cortex Reflex workspace (the session id is in the Settings session\'s first message). Create: stimulusSessionId + rrule (e.g. RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0; MINUTELY needs INTERVAL of 5 or more; prompt defaults to "Follow STIMULUS.md in this folder."). Change: taskId + any of rrule, prompt, name, enabled (false pauses). Remove: taskId + delete:true. Each fire runs a real agent turn and uses provider quota, and only runs while Cortex is open; every call needs the user\'s approval on a card. Only Stimulus sessions of Reflex workspaces can be scheduled this way.', {
    stimulusSessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,128}$' },
    taskId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,200}$', description: 'From cortex_reflex_schedule_status; omit to create.' },
    rrule: { type: 'string', minLength: 1, maxLength: 500 },
    prompt: { type: 'string', minLength: 1, maxLength: 2000 },
    name: { type: 'string', minLength: 1, maxLength: 200 },
    enabled: { type: 'boolean' },
    delete: { type: 'boolean' },
    fullAccess: { type: 'boolean', description: 'Also set the Stimulus session to Full access (needed for a scheduled run to use the network, e.g. to call the webhook with curl: its sandbox has none and nobody can approve). Shown on the approval card.' },
  }, [], true),
  tool('cortex_reflex_event_set', 'Choose which events wake the Stimulus session of a Cortex Reflex workspace (the session id is in the Settings session\'s first message). events replaces the current list: whatsapp-call (incoming WhatsApp call to CallBot), whatsapp-message (direct message to the auto-reply bot), whatsapp-group (message in an accounting group), phone-call (Call Assistant answered a call, macOS); an empty list removes them. These are mostly caused by strangers; every call needs the user\'s approval on a card.', {
    stimulusSessionId: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,128}$' },
    events: { type: 'array', maxItems: 4, items: { type: 'string', enum: ['whatsapp-call', 'whatsapp-message', 'whatsapp-group', 'phone-call'] } },
    includeDetails: { type: 'boolean', description: 'Also pass the sender\'s name and message text, not only the number. Default false.' },
    fullAccess: { type: 'boolean', description: 'Also set the Stimulus session to Full access (needed for an event run to use the network or run commands unattended). Risky with events from strangers; shown on the approval card.' },
  }, ['stimulusSessionId', 'events'], true),
  tool('cortex_reflex_test_status', 'Follow one cortex_reflex_test through the Reflex worker log by eventId: waiting, running, done or failed (with the worker\'s reason). waitMs (up to 25000) waits for a terminal state.', {
    eventId: { type: 'string', minLength: 8, maxLength: 64 },
    waitMs: { type: 'integer', minimum: 0, maximum: 25000 },
  }, ['eventId']),
  tool('accountant_status', 'Read one WhatsApp account\'s Accountant: configured companies, observed groups, and Google Sheets/Drive/report status. Omit accountId for the account used for Accountant.', account),
  tool('accountant_company_save', 'Create or update one account-scoped Accountant company bound to a WhatsApp group (groupId ends in @g.us; take it from accountant_status.observedGroups). Pass originalGroupId when changing the group of an existing company. Needs approval because it schedules group reminders. Syncs to that account\'s Google Sheet when connected.', {
    ...account,
    company: {
      type: 'object', additionalProperties: false,
      required: ['groupId', 'slug', 'companyName', 'language'],
      properties: {
        groupId: { type: 'string', maxLength: 512 },
        slug: { type: 'string', maxLength: 512, description: 'Lowercase letters, numbers and hyphens.' },
        companyName: { type: 'string', maxLength: 512 },
        language: { type: 'string', maxLength: 512, description: 'Reply language code such as en or vi.' },
        employeePhones: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 32 } },
        reminderCron: { type: 'string', maxLength: 512 },
        reminderPrompt: { type: 'string', maxLength: 2000 },
        respondToMentions: { type: 'boolean' },
        reportTemplateUrl: { type: 'string', maxLength: 512 },
        accountCodesUrl: { type: 'string', maxLength: 512, description: 'Google Sheet of account codes and descriptions used instead of looking accounts up; needs reportTemplateUrl.' },
        currency: { type: 'string', maxLength: 3, description: 'ISO 4217 code used when a receipt prints no currency, e.g. CHF or VND.' },
        provider: { type: 'string', enum: ['', 'claude', 'codex', 'grok', 'antigravity', 'meta'], description: 'AI provider for this company; empty uses the account default.' },
      },
    },
    originalGroupId: { type: 'string', minLength: 1, maxLength: 512 },
  }, ['company'], true, false, true),
  tool('accountant_setup_apply', 'Set up several Accountant companies (and optionally the Google Sheet) in ONE step with ONE approval card. Each companies[] item is the same patch as accountant_company_set (group + only the fields to set). The whole plan is checked first: if any item is invalid nothing is written and every error is returned. Use dryRun:true to get the plan without any card, show it to the user, then call again without dryRun. At most 10 companies; an item skipped for time is finished by repeating the call. Prefer this over several accountant_company_set calls.', {
    ...account,
    companies: { type: 'array', minItems: 1, maxItems: 10, items: {
      type: 'object', additionalProperties: false, required: ['group'],
      properties: {
        group: { type: 'string', minLength: 1, maxLength: 512, description: 'Observed group name or @g.us id (new), or the company name, slug or group id (existing).' },
        companyName: { type: 'string', minLength: 1, maxLength: 512 },
        language: { type: 'string', minLength: 1, maxLength: 512, description: 'Required for a new company.' },
        employeePhones: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 32 } },
        reminderCron: { type: 'string', maxLength: 512, description: 'Valid cron expression; required for a new company.' },
        reminderPrompt: { type: 'string', maxLength: 2000 },
        respondToMentions: { type: 'boolean' },
        reportTemplateUrl: { type: 'string', maxLength: 512 },
        accountCodesUrl: { type: 'string', maxLength: 512, description: 'Google Sheet of account codes and descriptions used instead of looking accounts up; needs reportTemplateUrl.' },
        currency: { type: 'string', maxLength: 3, description: 'ISO 4217 code used when a receipt prints no currency, e.g. CHF or VND.' },
        provider: { type: 'string', enum: ['', 'claude', 'codex', 'grok', 'antigravity', 'meta'] },
      },
    } },
    googleSheets: { type: 'object', additionalProperties: false, required: ['spreadsheetUrl', 'sheetName'], properties: {
      spreadsheetUrl: { type: 'string', maxLength: 1024 }, sheetName: { type: 'string', maxLength: 120 },
    }, description: 'Also connect this Google Sheet (needs the Cortex Google Account).' },
    dryRun: { type: 'boolean', description: 'Return the plan only: no card, nothing written.' },
  }, [], true, false, true),
  tool('accountant_company_set', 'Create or change ONE Accountant company from only the fields you give. "group" is the observed WhatsApp group name (or its @g.us id) for a new company, or the existing company\'s name, slug or group id. A new company needs "language" and "reminderCron" (ask the user; companyName defaults to the group name and the slug is derived). Existing companies keep every other field and their workspace. One approval card lists exactly what changes. Prefer this over accountant_company_save.', {
    ...account,
    group: { type: 'string', minLength: 1, maxLength: 512 },
    companyName: { type: 'string', minLength: 1, maxLength: 512 },
    language: { type: 'string', minLength: 1, maxLength: 512, description: 'Reply language code such as en or vi.' },
    employeePhones: { type: 'array', maxItems: 200, items: { type: 'string', maxLength: 32 }, description: 'Replaces the whole list.' },
    reminderCron: { type: 'string', maxLength: 512, description: 'Valid cron expression (required for a new company).' },
    reminderPrompt: { type: 'string', maxLength: 2000 },
    respondToMentions: { type: 'boolean' },
    reportTemplateUrl: { type: 'string', maxLength: 512 },
    accountCodesUrl: { type: 'string', maxLength: 512, description: 'Google Sheet of account codes and descriptions used instead of looking accounts up; needs reportTemplateUrl.' },
    currency: { type: 'string', maxLength: 3, description: 'ISO 4217 code used when a receipt prints no currency, e.g. CHF or VND.' },
    provider: { type: 'string', enum: ['', 'claude', 'codex', 'grok', 'antigravity', 'meta'], description: 'Empty uses the account default.' },
  }, ['group'], true, false, true),
  tool('accountant_company_conversation_list', 'List the stored agent conversations of one company (by name, slug or group id): which is active, which is the previous one. Only conversations in that company\'s own workspace and provider are listed.', {
    ...account, company: { type: 'string', minLength: 1, maxLength: 512 },
  }, ['company']),
  tool('accountant_company_conversation_new', 'Start a fresh agent conversation for a company: the next accounting message or reminder opens it and the current one becomes the previous conversation. Receipts and the ledger stay. Refused while the company is replying. Needs approval.', {
    ...account, company: { type: 'string', minLength: 1, maxLength: 512 },
  }, ['company'], true),
  tool('accountant_company_conversation_select', 'Continue a stored conversation for a company (the provider cannot change). The current active session is used as the stale-selection fence unless expectedSessionId is given. Refused while the company is replying. Needs approval.', {
    ...account, company: { type: 'string', minLength: 1, maxLength: 512 }, provider: waProvider,
    sessionId: { type: 'string', minLength: 1, maxLength: 256 }, expectedSessionId: { type: 'string', minLength: 1, maxLength: 256 },
  }, ['company', 'provider', 'sessionId'], true),
  tool('accountant_company_delete', 'Delete one Accountant company configuration by WhatsApp groupId. Only for the user\'s explicit request; needs approval. Receipts and chat history stay on disk.', {
    ...account,
    groupId: { type: 'string', minLength: 1, maxLength: 512 },
  }, ['groupId'], true, true, true),
  tool('accountant_google_sheets_connect', 'Connect the Accountant to a Google Sheet (URL plus sheet tab name) through the user\'s Cortex Google Account (Settings → Google Account; if not connected, tell the user to connect it first), then sync the configuration. Needs approval.', {
    ...account,
    spreadsheetUrl: { type: 'string', minLength: 1, maxLength: 1024 },
    sheetName: { type: 'string', minLength: 1, maxLength: 120 },
  }, ['spreadsheetUrl', 'sheetName'], true, false, true),
  tool('accountant_google_sheets_disconnect', 'Disconnect one WhatsApp account\'s Accountant from its Google Sheet. The spreadsheet itself is untouched.', account, [], true, true),
  tool('accountant_sync', 'Sync the Accountant now: "config" writes company rows to the connected Sheet, "receipts" uploads recorded receipts to Google Drive. Needs approval.', {
    ...account,
    target: { type: 'string', enum: ['config', 'receipts'] },
  }, ['target'], true, false, true),
  tool('accountant_skill_get', 'Read the Accountant instructions (markdown) the worker follows for receipts and replies.'),
  tool('accountant_skill_set', 'Replace the Accountant instructions with new markdown (max 128 KiB). Read them first with accountant_skill_get and keep what the user did not ask to change. Put a new rule as a bullet inside the matching section (usually Boundaries), never as a bare line at the end; the worker answers customers and must not quote these instructions. Needs approval.', {
    content: { type: 'string', minLength: 1, maxLength: 131072 },
  }, ['content'], true),
];

// Every whatsapp_* tool (except account management and the group refresh that
// already declare it) can act on one account; omitting accountId means Personal.
const ACCOUNT_AWARE = new Set(['whatsapp_status', 'whatsapp_logs', 'whatsapp_set_running', 'whatsapp_logout', 'whatsapp_auto_reply_set',
  'whatsapp_send_message', 'whatsapp_blacklist_set', 'whatsapp_reply_scope_set', 'whatsapp_reply_limit_set']);
export const MESSENGER_TOOLS = BASE_TOOLS.map((entry) => (ACCOUNT_AWARE.has(entry.name)
  ? { ...entry, inputSchema: { ...entry.inputSchema, properties: { ...account, ...entry.inputSchema.properties } } }
  : entry));

export const MESSENGER_TOOL_NAMES = new Set(MESSENGER_TOOLS.map(({ name }) => name));

export async function callMessengerTool(name, args, { request, capability, turnId }) {
  if (!MESSENGER_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('Messenger tools require an active Cortex turn.');
  const value = await request('/api/messenger-tools/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool: name, arguments: args }),
  }, 55_000);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
