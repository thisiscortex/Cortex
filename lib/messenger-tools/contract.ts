/**
 * Argument contract for the messenger MCP tools (WhatsApp, Telegram, Remote
 * Resume, Accountant). The stdio server validates the same shapes with JSON
 * Schema; this is the host-side check, because the host never trusts the MCP.
 */
export class MessengerToolError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export type MessengerToolArguments = Record<string, unknown>;

type FieldCheck = (value: unknown) => void;

const fail = (message: string): never => { throw new MessengerToolError('invalid_arguments', message); };
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const bool: FieldCheck = (value) => { if (typeof value !== 'boolean') fail('Expected a boolean.'); };
const text = (max: number, min = 1): FieldCheck => (value) => {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
    fail(`Expected text of ${min}-${max} characters.`);
  }
};
const integer = (min: number, max: number): FieldCheck => (value) => {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) fail(`Expected an integer from ${min} to ${max}.`);
};
const oneOf = (...allowed: string[]): FieldCheck => (value) => {
  if (typeof value !== 'string' || !allowed.includes(value)) fail(`Expected one of: ${allowed.join(', ')}.`);
};
const providerFlags = (...providers: string[]): FieldCheck => (value) => {
  if (!isObject(value) || !Object.keys(value).length) fail('Expected an object of provider booleans.');
  for (const [key, flag] of Object.entries(value as Record<string, unknown>)) {
    if (!providers.includes(key) || typeof flag !== 'boolean') fail(`Providers must be booleans for: ${providers.join(', ')}.`);
  }
};
const WHATSAPP_PROVIDERS = ['claude', 'codex', 'grok', 'antigravity', 'meta'];
const employeePhones: FieldCheck = (value) => {
  if (!Array.isArray(value) || value.length > 200 || value.some((phone) => typeof phone !== 'string' || phone.length > 32)) fail('employeePhones must be a list of phone numbers.');
};
const companyPatch: FieldCheck = (value) => {
  const allowed = ['group', 'companyName', 'language', 'employeePhones', 'reminderCron', 'reminderPrompt', 'respondToMentions', 'autoCorrectOldRecords', 'reportTemplateUrl', 'accountCodesUrl', 'provider', 'currency'];
  if (!isObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) fail('companies[] has an unexpected field.');
  const record = value as Record<string, unknown>;
  text(512)(record.group);
  for (const key of ['companyName', 'language']) if (record[key] !== undefined) text(512)(record[key]);
  for (const key of ['reminderCron', 'reportTemplateUrl', 'accountCodesUrl']) if (record[key] !== undefined) text(512, 0)(record[key]);
  if (record.reminderPrompt !== undefined) text(2000, 0)(record.reminderPrompt);
  if (record.employeePhones !== undefined) employeePhones(record.employeePhones);
  if (record.respondToMentions !== undefined) bool(record.respondToMentions);
  if (record.autoCorrectOldRecords !== undefined) bool(record.autoCorrectOldRecords);
  if (record.currency !== undefined) text(3, 0)(record.currency);
  if (record.provider !== undefined) oneOf('', ...WHATSAPP_PROVIDERS)(record.provider);
};
const setupSheets: FieldCheck = (value) => {
  if (!isObject(value) || Object.keys(value).some((key) => key !== 'spreadsheetUrl' && key !== 'sheetName')) fail('googleSheets takes spreadsheetUrl and sheetName.');
  text(1024)((value as Record<string, unknown>).spreadsheetUrl); text(120)((value as Record<string, unknown>).sheetName);
};
const companyBatch: FieldCheck = (value) => {
  if (!Array.isArray(value) || value.length > 10) fail('Expected a list of up to 10 companies.');
  for (const entry of value as unknown[]) companyPatch(entry);
};
const company: FieldCheck = (value) => {
  const allowed = ['groupId', 'slug', 'companyName', 'language', 'employeePhones', 'reminderCron', 'reminderPrompt', 'respondToMentions', 'autoCorrectOldRecords', 'reportTemplateUrl', 'accountCodesUrl', 'provider', 'currency'];
  if (!isObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) fail('company has an unexpected field.');
  const record = value as Record<string, unknown>;
  for (const key of ['groupId', 'slug', 'companyName', 'language']) if (record[key] === undefined) fail(`company.${key} is required.`);
  for (const key of ['groupId', 'slug', 'companyName', 'language', 'reminderCron', 'reminderPrompt', 'reportTemplateUrl', 'accountCodesUrl', 'currency']) {
    if (record[key] !== undefined) text(key === 'reminderPrompt' ? 2000 : 512, 0)(record[key]);
  }
  if (record.provider !== undefined) oneOf('', ...WHATSAPP_PROVIDERS)(record.provider);
  if (record.respondToMentions !== undefined && typeof record.respondToMentions !== 'boolean') fail('company.respondToMentions must be a boolean.');
  if (record.autoCorrectOldRecords !== undefined && typeof record.autoCorrectOldRecords !== 'boolean') fail('company.autoCorrectOldRecords must be a boolean.');
  const phones = record.employeePhones;
  if (phones !== undefined && (!Array.isArray(phones) || phones.length > 200 || phones.some((phone) => typeof phone !== 'string' || phone.length > 32))) {
    fail('company.employeePhones must be a list of phone numbers.');
  }
};

const sessionId: FieldCheck = (value) => {
  // Same shape the Cortex Reflex worker accepts for a session id.
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) fail('sessionId must be 8-128 letters, digits, - or _.');
};
// Mirrors REFLEX_EVENTS; this module imports nothing so verifiers can load it.
const REFLEX_EVENT_NAMES = ['whatsapp-call', 'whatsapp-message', 'whatsapp-group', 'phone-call'];
const reflexEvents: FieldCheck = (value) => {
  if (!Array.isArray(value) || value.length > REFLEX_EVENT_NAMES.length || value.some((event) => !REFLEX_EVENT_NAMES.includes(event))) {
    fail(`events must be a list of: ${REFLEX_EVENT_NAMES.join(', ')}.`);
  }
};
const contactList = (max: number): FieldCheck => (value) => {
  if (!Array.isArray(value) || !value.length || value.length > max) fail(`Expected a list of 1-${max} contacts.`);
  for (const entry of value as unknown[]) text(64)(entry);
};
const countryCodeField: FieldCheck = (value) => {
  if (typeof value !== 'string' || !/^\+?[1-9]\d{0,3}$/.test(value)) fail('countryCode must be a calling code such as 1 or +44.');
};
const scheduleTaskId: FieldCheck = (value) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(value)) fail('Invalid taskId.');
};
const operationId: FieldCheck = (value) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(value)) fail('Invalid id.');
};
const whatsappAccountId: FieldCheck = (value) => {
  if (typeof value !== 'string' || (value !== 'legacy-default' && !/^wa_[a-f0-9]{24}$/.test(value))) fail('Invalid WhatsApp accountId.');
};
const contactKeyField: FieldCheck = (value) => {
  if (typeof value !== 'string' || value.length > 128 || !/^(?:[0-9]+@(?:c\.us|lid)|whatsapp:wa_[a-f0-9]{24}:[0-9]+@(?:c\.us|lid))$/.test(value)) fail('key must be a contact key from whatsapp_contacts_list.');
};
const REFLEX_PROVIDER = oneOf('claude', 'codex', 'local');

const TELEGRAM_PROVIDERS = ['claude', 'codex'];
const RESUME_PROVIDERS = ['claude', 'codex', 'local'];

interface ToolSpec { fields: Record<string, FieldCheck>; required?: string[]; write: boolean }

export const MESSENGER_TOOL_SPECS: Record<string, ToolSpec> = {
  whatsapp_status: { fields: { accountId: whatsappAccountId }, write: false },
  whatsapp_logs: { fields: { accountId: whatsappAccountId, lines: integer(1, 200) }, write: false },
  whatsapp_set_running: { fields: { accountId: whatsappAccountId, running: bool }, required: ['running'], write: true },
  whatsapp_accounts_list: { fields: {}, write: false },
  whatsapp_account_add: { fields: { label: text(60) }, write: true },
  whatsapp_account_rename: { fields: { accountId: whatsappAccountId, label: text(60) }, required: ['accountId', 'label'], write: true },
  whatsapp_account_remove: { fields: { accountId: whatsappAccountId }, required: ['accountId'], write: true },
  whatsapp_contacts_list: { fields: { accountId: whatsappAccountId }, write: false },
  whatsapp_contact_persona_get: { fields: { accountId: whatsappAccountId, key: contactKeyField }, required: ['key'], write: false },
  whatsapp_contact_add: { fields: { accountId: whatsappAccountId, phone: text(32), countryCode: countryCodeField }, required: ['phone'], write: true },
  whatsapp_contact_persona_set: { fields: { accountId: whatsappAccountId, key: contactKeyField, persona: text(4000, 0) }, required: ['key', 'persona'], write: true },
  whatsapp_conversation_list: { fields: { accountId: whatsappAccountId, key: contactKeyField, provider: oneOf(...WHATSAPP_PROVIDERS) }, required: ['key'], write: false },
  whatsapp_conversation_select: {
    fields: { accountId: whatsappAccountId, key: contactKeyField, provider: oneOf(...WHATSAPP_PROVIDERS), sessionId: text(256), expectedSessionId: text(256) },
    required: ['key', 'provider', 'sessionId'], write: true,
  },
  whatsapp_conversation_new: { fields: { accountId: whatsappAccountId, key: contactKeyField, provider: oneOf(...WHATSAPP_PROVIDERS) }, required: ['key', 'provider'], write: true },
  whatsapp_refresh_groups: { fields: { accountId: whatsappAccountId }, write: true },
  whatsapp_logout: { fields: { accountId: whatsappAccountId }, write: true },
  whatsapp_auto_reply_set: {
    fields: { accountId: whatsappAccountId, providers: providerFlags(...WHATSAPP_PROVIDERS), systemPrompt: text(4000) }, write: true,
  },
  telegram_status: { fields: {}, write: false },
  telegram_logs: { fields: { lines: integer(1, 200) }, write: false },
  telegram_set_running: { fields: { running: bool }, required: ['running'], write: true },
  telegram_credentials_set: {
    fields: { apiId: integer(1, 2_147_483_647), apiHash: text(64, 0) }, required: ['apiId'], write: true,
  },
  whatsapp_send_message: {
    fields: { accountId: whatsappAccountId, recipients: contactList(5), text: text(2000), countryCode: countryCodeField }, required: ['recipients', 'text'], write: true,
  },
  telegram_send_message: {
    fields: { recipients: contactList(5), text: text(2000), countryCode: countryCodeField }, required: ['recipients', 'text'], write: true,
  },
  whatsapp_blacklist_set: {
    fields: { accountId: whatsappAccountId, add: contactList(50), remove: contactList(50), set: contactList(200), countryCode: countryCodeField }, write: true,
  },
  telegram_blacklist_set: {
    fields: { add: contactList(50), remove: contactList(50), set: contactList(200), countryCode: countryCodeField }, write: true,
  },
  whatsapp_reply_scope_set: {
    fields: { accountId: whatsappAccountId, mode: oneOf('all', 'only'), add: contactList(50), remove: contactList(50), set: contactList(200), countryCode: countryCodeField }, write: true,
  },
  telegram_reply_scope_set: {
    fields: { mode: oneOf('all', 'only'), add: contactList(50), remove: contactList(50), set: contactList(200), countryCode: countryCodeField }, write: true,
  },
  // Bounds mirror lib/messengers/reply-limit.ts (1-100 replies, 1-1440 minutes).
  whatsapp_reply_limit_set: {
    fields: { accountId: whatsappAccountId, maxReplies: integer(1, 100), windowMinutes: integer(1, 1440) }, write: true,
  },
  telegram_reply_limit_set: {
    fields: { maxReplies: integer(1, 100), windowMinutes: integer(1, 1440) }, write: true,
  },
  telegram_unlink: { fields: { revokeCredentials: bool }, write: true },
  telegram_auto_reply_set: {
    fields: { providers: providerFlags(...TELEGRAM_PROVIDERS), systemPrompt: text(4000) }, write: true,
  },
  cortex_reflex_status: { fields: {}, write: false },
  cortex_reflex_set: { fields: { providers: providerFlags(...RESUME_PROVIDERS) }, required: ['providers'], write: true },
  cortex_reflex_webhook: {
    fields: { provider: REFLEX_PROVIDER, sessionId, message: text(2000) }, required: ['provider'], write: false,
  },
  cortex_reflex_session_create: { fields: { provider: REFLEX_PROVIDER }, required: ['provider'], write: true },
  cortex_reflex_session_status: { fields: { operationId, waitMs: integer(0, 25_000) }, required: ['operationId'], write: false },
  cortex_reflex_test: {
    fields: { provider: REFLEX_PROVIDER, sessionId, message: text(2000) }, required: ['provider', 'sessionId'], write: true,
  },
  cortex_reflex_test_status: { fields: { eventId: operationId, waitMs: integer(0, 25_000) }, required: ['eventId'], write: false },
  cortex_reflex_schedule_status: { fields: {}, write: false },
  cortex_reflex_schedule_set: {
    fields: { stimulusSessionId: sessionId, taskId: scheduleTaskId, rrule: text(500), prompt: text(2000), name: text(200), enabled: bool, delete: bool, fullAccess: bool }, write: true,
  },
  cortex_reflex_event_set: {
    fields: { stimulusSessionId: sessionId, events: reflexEvents, includeDetails: bool, fullAccess: bool }, required: ['stimulusSessionId', 'events'], write: true,
  },
  accountant_status: { fields: { accountId: whatsappAccountId }, write: false },
  accountant_company_save: { fields: { accountId: whatsappAccountId, company, originalGroupId: text(512) }, required: ['company'], write: true },
  accountant_setup_apply: {
    fields: { accountId: whatsappAccountId, companies: companyBatch, googleSheets: setupSheets, dryRun: bool }, write: true,
  },
  accountant_company_set: {
    fields: {
      accountId: whatsappAccountId, group: text(512), companyName: text(512), language: text(512), employeePhones: employeePhones,
      reminderCron: text(512, 0), reminderPrompt: text(2000, 0), respondToMentions: bool, autoCorrectOldRecords: bool, reportTemplateUrl: text(512, 0), accountCodesUrl: text(512, 0), currency: text(3, 0), provider: oneOf('', ...WHATSAPP_PROVIDERS),
    },
    required: ['group'], write: true,
  },
  accountant_company_conversation_list: { fields: { accountId: whatsappAccountId, company: text(512) }, required: ['company'], write: false },
  accountant_company_conversation_new: { fields: { accountId: whatsappAccountId, company: text(512) }, required: ['company'], write: true },
  accountant_company_conversation_select: {
    fields: { accountId: whatsappAccountId, company: text(512), provider: oneOf(...WHATSAPP_PROVIDERS), sessionId: text(256), expectedSessionId: text(256) },
    required: ['company', 'provider', 'sessionId'], write: true,
  },
  accountant_company_delete: { fields: { accountId: whatsappAccountId, groupId: text(512) }, required: ['groupId'], write: true },
  accountant_google_sheets_connect: {
    fields: { accountId: whatsappAccountId, spreadsheetUrl: text(1024), sheetName: text(120) }, required: ['spreadsheetUrl', 'sheetName'], write: true,
  },
  accountant_google_sheets_disconnect: { fields: { accountId: whatsappAccountId }, write: true },
  accountant_sync: { fields: { accountId: whatsappAccountId, target: oneOf('config', 'receipts') }, required: ['target'], write: true },
  accountant_skill_get: { fields: {}, write: false },
  accountant_skill_set: { fields: { content: text(128 * 1024) }, required: ['content'], write: true },
};

export const MESSENGER_TOOL_NAMES: readonly string[] = Object.keys(MESSENGER_TOOL_SPECS);

export function isMessengerReadTool(tool: string): boolean {
  return MESSENGER_TOOL_SPECS[tool]?.write === false;
}

export function validateMessengerTool(body: unknown): { tool: string; args: MessengerToolArguments } {
  if (!isObject(body) || Object.keys(body).some((key) => key !== 'tool' && key !== 'arguments')
    || typeof body.tool !== 'string' || !Object.hasOwn(MESSENGER_TOOL_SPECS, body.tool) || !isObject(body.arguments)) {
    fail('A known tool and arguments object are required.');
  }
  const tool = (body as Record<string, unknown>).tool as string;
  const args = (body as Record<string, unknown>).arguments as MessengerToolArguments;
  const spec = MESSENGER_TOOL_SPECS[tool];
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    const check = spec.fields[key];
    if (!check) fail(`Unexpected argument: ${key}.`);
    check(value);
  }
  for (const key of spec.required ?? []) if (args[key] === undefined) fail(`${key} is required.`);
  if ((tool === 'whatsapp_auto_reply_set' || tool === 'telegram_auto_reply_set')
    && args.providers === undefined && args.systemPrompt === undefined) fail('Give providers and/or systemPrompt.');
  return { tool, args };
}
