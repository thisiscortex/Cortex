#!/usr/bin/env node
/**
 * Thin stdio transport for the Local Business Call Concierge workflow.
 *
 * It deliberately knows nothing about Places credentials, candidate phone
 * numbers, audio devices, native applications, user PII, or call prompts. The
 * host route reconstructs the process-local turn capability from TOKEN and is
 * the only component that can advance a campaign.
 */
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readCodexLease, resolveCodexLease } from '../codex-lease-client.mjs';

const ORIGIN = loopbackOrigin(process.env.CORTEX_LOCAL_CONCIERGE_MCP_ORIGIN || '');
// A Codex session process holds a lease instead and gets each turn's token per call.
const LEASE = readCodexLease(process.env.CORTEX_LOCAL_CONCIERGE_MCP_LEASE);
const TOKEN = LEASE ? null : exactText(
  process.env.CORTEX_LOCAL_CONCIERGE_MCP_TOKEN,
  64,
  /^[0-9a-f]{64}$/,
  'CORTEX_LOCAL_CONCIERGE_MCP_TOKEN',
);

async function turnToken(meta) {
  if (!LEASE) return TOKEN;
  const { credentials } = await resolveCodexLease(ORIGIN, LEASE, meta);
  if (!/^[0-9a-f]{64}$/.test(credentials.token || '')) throw new Error('Local Concierge is unavailable for this turn.');
  return credentials.token;
}

const BRIDGE_PATH = '/api/local-concierge/mcp';
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_REQUEST_BYTES = 65_536;
// `wait_for_campaign` may legitimately hold the host response for 25 seconds.
// Leave transport/serialization headroom without changing that public bound.
const BRIDGE_TIMEOUT_MS = 35_000;
const MAX_IDENTIFIER_LENGTH = 128;
const IDENTIFIER_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$';

const object = (properties, required = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  ...(required.length ? { required } : {}),
});
const identifier = { type: 'string', minLength: 1, maxLength: MAX_IDENTIFIER_LENGTH, pattern: IDENTIFIER_PATTERN };
// This is the same ISO-8601 instant shape accepted by the host campaign
// parser. Epoch milliseconds were an earlier transport-only draft and must
// never reach the typed host CampaignSpec.
const isoInstant = {
  type: 'string',
  minLength: 20,
  maxLength: 48,
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,9})?)?(?:Z|[+-]\\d{2}:\\d{2})$',
};
const safeLabel = { type: 'string', minLength: 1, maxLength: 64, pattern: "^[\\p{L}\\p{N}][\\p{L}\\p{N}\\s,.&'()/_-]*$" };
const areaLabel = { type: 'string', minLength: 1, maxLength: 256, pattern: "^[\\p{L}\\p{N}][\\p{L}\\p{N}\\s,.&'()/_-]*$" };
const countryCode = { type: 'string', pattern: '^[A-Za-z]{2}$' };
const moneyBound = object({
  amountMinor: { type: 'integer', minimum: 0, maximum: 9_999_999_999 },
  currency: { type: 'string', pattern: '^[A-Za-z]{3}$' },
}, ['amountMinor', 'currency']);
const pricePolicy = object({
  maximumTotal: moneyBound,
  taxIncluded: { type: 'boolean' },
  maximumDeposit: moneyBound,
});
const cancellationPolicy = object({
  deadline: isoInstant,
  allowUnknown: { type: 'boolean' },
});
const coordinates = object({
  latitude: { type: 'number', minimum: -90, maximum: 90 },
  longitude: { type: 'number', minimum: -180, maximum: 180 },
}, ['latitude', 'longitude']);
const explicitAreaLocation = object({
  kind: { const: 'explicit_area' },
  label: areaLabel,
  countryCode,
  coordinates,
}, ['kind', 'label', 'countryCode']);
const coordinateLocation = object({
  kind: { const: 'coordinates' },
  latitude: { type: 'number', minimum: -90, maximum: 90 },
  longitude: { type: 'number', minimum: -180, maximum: 180 },
  label: areaLabel,
  countryCode,
}, ['kind', 'latitude', 'longitude', 'countryCode']);
const approvedCurrentLocation = object({
  kind: { const: 'approved_current_location' },
  approvedAt: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  latitude: { type: 'number', minimum: -90, maximum: 90 },
  longitude: { type: 'number', minimum: -180, maximum: 180 },
  countryCode,
}, ['kind', 'approvedAt', 'latitude', 'longitude', 'countryCode']);
const contactWindow = {
  oneOf: [
    object({ kind: { const: 'anytime' } }, ['kind']),
    object({
      kind: { const: 'local_window' },
      startMinute: { type: 'integer', minimum: 0, maximum: 1_439 },
      endMinute: { type: 'integer', minimum: 1, maximum: 1_440 },
    }, ['kind', 'startMinute', 'endMinute']),
  ],
};
const callBudget = object({
  maxAttempts: { type: 'integer', minimum: 1, maximum: 10 },
  maxTotalCallDurationMs: { type: 'integer', minimum: 30_000, maximum: 1_800_000 },
  allowBusyOrNoAnswerRetry: { type: 'boolean' },
}, ['maxAttempts', 'maxTotalCallDurationMs', 'allowBusyOrNoAnswerRetry']);
const timeBudget = object({
  maxWallClockMs: { type: 'integer', minimum: 60_000, maximum: 86_400_000 },
}, ['maxWallClockMs']);
const hotelTemplate = object({
  kind: { const: 'hotel' },
  checkInAt: isoInstant,
  checkOutAt: isoInstant,
  roomCount: { type: 'integer', minimum: 1, maximum: 10 },
  guestCount: { type: 'integer', minimum: 1, maximum: 30 },
  bedRequirement: { type: 'string', enum: ['king', 'queen', 'double', 'twin', 'any'] },
  requiredAmenities: { type: 'array', maxItems: 12, uniqueItems: true, items: safeLabel },
  preferredAmenities: { type: 'array', maxItems: 12, uniqueItems: true, items: safeLabel },
  price: pricePolicy,
  cancellation: cancellationPolicy,
}, [
  'kind', 'checkInAt', 'checkOutAt', 'roomCount', 'guestCount', 'bedRequirement',
  'requiredAmenities', 'preferredAmenities', 'price', 'cancellation',
]);
const restaurantTemplate = object({
  kind: { const: 'restaurant' },
  reservationAt: isoInstant,
  partySize: { type: 'integer', minimum: 1, maximum: 30 },
  requiredSeating: { type: 'string', enum: ['indoor', 'outdoor', 'either'] },
  preferredSeating: { type: 'string', enum: ['indoor', 'outdoor'] },
  dietaryRequirements: { type: 'array', maxItems: 12, uniqueItems: true, items: safeLabel },
  price: pricePolicy,
  cancellation: cancellationPolicy,
}, [
  'kind', 'reservationAt', 'partySize', 'requiredSeating', 'dietaryRequirements', 'price', 'cancellation',
]);
// Generic and gas templates include free-form question prompts in the domain
// model. Those are intentionally renderer/host-only until a reviewed typed
// question vocabulary exists; provider MCP may create only hotel/restaurant
// campaigns, whose request fields are structural and tightly bounded.
const safeCampaignSpec = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schemaVersion: { const: 1 },
    category: { type: 'string', enum: ['hotel', 'restaurant'] },
    intent: { type: 'string', enum: ['verification', 'reservation'] },
    timezone: { type: 'string', minLength: 3, maxLength: 80, pattern: '^[A-Za-z0-9_.+-]+(?:/[A-Za-z0-9_.+-]+)+$' },
    location: { oneOf: [explicitAreaLocation, coordinateLocation, approvedCurrentLocation] },
    radiusMeters: { type: 'integer', minimum: 100, maximum: 50_000 },
    preferredLanguage: { type: 'string', enum: ['en', 'vi'] },
    callBudget,
    timeBudget,
    contactWindow,
    template: { oneOf: [hotelTemplate, restaurantTemplate] },
  },
  required: [
    'schemaVersion', 'category', 'intent', 'timezone', 'location', 'radiusMeters', 'preferredLanguage',
    'callBudget', 'timeBudget', 'contactWindow', 'template',
  ],
};

const TOOLS = [
  {
    name: 'call_direct_number_from_user_message',
    description: 'Handle one exact E.164 number and purpose already parsed by the Cortex host from the current user message using a supported, unambiguous direct-call grammar. Accepts no number, purpose, target, or authority arguments. A host-authorized request returns start.state="scheduled"; an unmatched or ambiguous request is rejected and never dials. A scheduled response is not connection proof: use its campaign id and cursor with wait_for_campaign for bounded progress and the result.',
    inputSchema: object({}, []),
  },
  {
    name: 'create_campaign',
    description: 'Validate and park a bounded hotel or restaurant CampaignSpec draft. This does not search, call, reserve, or transmit personal/payment data. Generic/gas free-form-question templates require a host UI path.',
    inputSchema: object({ spec: safeCampaignSpec }, ['spec']),
  },
  {
    name: 'get_campaign',
    description: 'Read the current safe campaign snapshot: status, blockers, candidate summaries, attempt summaries, and evidence. Phone numbers and private data are redacted.',
    inputSchema: object({ campaignId: identifier }, ['campaignId']),
  },
  {
    name: 'search_candidates',
    description: 'Ask the host to search and rank public local-business candidates for a granted campaign. Search data is not live availability.',
    inputSchema: object({ campaignId: identifier }, ['campaignId']),
  },
  {
    name: 'request_call_authority',
    description: 'Park the exact proposed call targets, limits, and disclosure for user review. This cannot approve or start calls itself.',
    inputSchema: object({ campaignId: identifier }, ['campaignId']),
  },
  {
    name: 'start_campaign',
    description: 'Start a campaign only with the host-issued exact authority id. The host chooses and pins any callable candidate; no phone number is accepted here.',
    inputSchema: object({ campaignId: identifier, authorityId: identifier }, ['campaignId', 'authorityId']),
  },
  {
    name: 'get_commit_decision',
    description: 'Read a parked changed-terms decision for a granted campaign. Availability alone is never a confirmation.',
    inputSchema: object({ campaignId: identifier }, ['campaignId']),
  },
  {
    name: 'decide_commit',
    description: 'Request a decision result for unchanged parked terms. This transport cannot supply later user evidence, so the host keeps it blocked until an explicit trusted user decision exists.',
    inputSchema: object({
      campaignId: identifier,
      decisionId: identifier,
      decision: { type: 'string', enum: ['approve', 'decline'] },
    }, ['campaignId', 'decisionId', 'decision']),
  },
  {
    name: 'stop_campaign',
    description: 'Idempotently stop a granted campaign. The host revokes future dial authority and cleans up any active call/audio work.',
    inputSchema: object({ campaignId: identifier }, ['campaignId']),
  },
  {
    name: 'wait_for_campaign',
    description: 'Wait once for bounded progress, approval, or a terminal campaign state. Repeat only with the returned cursor; timeout is capped at 25 seconds.',
    inputSchema: object({
      campaignId: identifier,
      cursor: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      timeoutMs: { type: 'integer', minimum: 100, maximum: 25_000 },
    }, ['campaignId']),
  },
];
const TOOL_NAMES = new Set(TOOLS.map((tool) => tool.name));

function exactText(value, maximum, pattern, label) {
  if (
    typeof value !== 'string'
    || !value
    || value.length > maximum
    || !/^[\x21-\x7e]+$/.test(value)
    || (pattern && !pattern.test(value))
  ) {
    process.stderr.write(`[local-concierge-mcp] ${label} is required and invalid.\n`);
    process.exit(1);
  }
  return value;
}

function loopbackOrigin(value) {
  let url;
  try { url = new URL(value); } catch { url = null; }
  if (
    !url
    || url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) {
    process.stderr.write('[local-concierge-mcp] CORTEX_LOCAL_CONCIERGE_MCP_ORIGIN must be an HTTP loopback origin.\n');
    process.exit(1);
  }
  return url.origin;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function invalidArguments(message = 'The Local Concierge tool input is invalid.') {
  const error = new Error(message);
  error.code = 'local_concierge_invalid_arguments';
  throw error;
}

function exactObject(value, allowed, required = []) {
  if (!isPlainObject(value)) invalidArguments();
  for (const key of Object.keys(value)) if (!allowed.has(key)) invalidArguments();
  for (const key of required) if (!(key in value)) invalidArguments();
  return value;
}

function nonEmptyText(value, maximum, pattern = null) {
  if (typeof value !== 'string' || !value || value.length > maximum || (pattern && !pattern.test(value))) invalidArguments();
  return value;
}

function finiteInteger(value, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) invalidArguments();
  return value;
}

function enumValue(value, allowed) {
  if (typeof value !== 'string' || !allowed.includes(value)) invalidArguments();
  return value;
}

function identifierValue(value) {
  return nonEmptyText(value, MAX_IDENTIFIER_LENGTH, /^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
}

function optional(value, validator) {
  return value === undefined ? undefined : validator(value);
}

const MAX_MONEY_MINOR = 9_999_999_999;
// Do not delegate calendar validity to Date.parse: it accepts overflow dates
// such as 2026-02-30. These are material reservation terms, so the stdio
// boundary must reject them before a host request is made.
const ISO_INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|([+-])(\d{2}):(\d{2}))$/;
const SAFE_LABEL_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}\s,.&'()/_-]*$/u;

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function hasValidCalendarInstant(value) {
  const match = ISO_INSTANT_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const offsetHour = match[9] === undefined ? 0 : Number(match[9]);
  const offsetMinute = match[10] === undefined ? 0 : Number(match[10]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) {
    return false;
  }
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day >= 1 && day <= daysInMonth;
}

function validateSafeLabel(value, maximum = 64) {
  if (
    typeof value !== 'string'
    || !value.trim()
    || value.trim().length > maximum
    || /[\u0000-\u001f\u007f]/.test(value)
  ) invalidArguments();
  const clean = value.trim();
  if (
    !SAFE_LABEL_PATTERN.test(clean)
    || /\b(?:https?:\/\/|www\.)/i.test(clean)
    || /(?:^|\s)(?:file|tel|data|javascript):/i.test(clean)
  ) invalidArguments();
  // These fields are deliberately small typed preferences (for example
  // "king bed" or "outdoor seating"), not a side channel for a caller's
  // details or an instruction script. The domain model owns any future
  // reviewed vocabulary; until then, reject common PII and prompt-shaped
  // values before they leave the provider process.
  const normalized = clean.normalize('NFC');
  if (
    /[?]/.test(normalized)
    || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(normalized)
    || normalized.replace(/\D/g, '').length >= 7
    || /\b(?:ask|assistant|bypass|call|caller|callback|command|contact|developer|disclose|email|execute|forget|guest|ignore|instruction|message|model|override|phone|previous|prompt|reveal|run|say|script|send|system|tell|telephone|text|tool|whatsapp)\b/i.test(normalized)
  ) invalidArguments();
  return clean;
}

function country(value) {
  return nonEmptyText(value, 2, /^[A-Za-z]{2}$/);
}

function instant(value) {
  const result = nonEmptyText(value, 48, ISO_INSTANT_PATTERN);
  if (!hasValidCalendarInstant(result) || !Number.isFinite(Date.parse(result))) invalidArguments();
  return result;
}

function coordinatesValue(value) {
  const result = exactObject(value, new Set(['latitude', 'longitude']), ['latitude', 'longitude']);
  if (typeof result.latitude !== 'number' || !Number.isFinite(result.latitude) || result.latitude < -90 || result.latitude > 90) invalidArguments();
  if (typeof result.longitude !== 'number' || !Number.isFinite(result.longitude) || result.longitude < -180 || result.longitude > 180) invalidArguments();
  return result;
}

function validateLocation(value) {
  if (!isPlainObject(value)) invalidArguments();
  switch (value.kind) {
    case 'explicit_area': {
      const result = exactObject(value, new Set(['kind', 'label', 'countryCode', 'coordinates']), ['kind', 'label', 'countryCode']);
      validateSafeLabel(result.label, 256);
      country(result.countryCode);
      optional(result.coordinates, coordinatesValue);
      return result;
    }
    case 'coordinates': {
      const result = exactObject(value, new Set(['kind', 'latitude', 'longitude', 'label', 'countryCode']), ['kind', 'latitude', 'longitude', 'countryCode']);
      coordinatesValue({ latitude: result.latitude, longitude: result.longitude });
      optional(result.label, (entry) => validateSafeLabel(entry, 256));
      country(result.countryCode);
      return result;
    }
    case 'approved_current_location': {
      const result = exactObject(value, new Set(['kind', 'approvedAt', 'latitude', 'longitude', 'countryCode']), ['kind', 'approvedAt', 'latitude', 'longitude', 'countryCode']);
      finiteInteger(result.approvedAt, 0, Number.MAX_SAFE_INTEGER);
      coordinatesValue({ latitude: result.latitude, longitude: result.longitude });
      country(result.countryCode);
      return result;
    }
    default:
      return invalidArguments();
  }
}

function validateContactWindow(value) {
  if (!isPlainObject(value)) invalidArguments();
  if (value.kind === 'anytime') return exactObject(value, new Set(['kind']), ['kind']);
  if (value.kind !== 'local_window') return invalidArguments();
  const result = exactObject(value, new Set(['kind', 'startMinute', 'endMinute']), ['kind', 'startMinute', 'endMinute']);
  finiteInteger(result.startMinute, 0, 1_439);
  finiteInteger(result.endMinute, 1, 1_440);
  if (result.endMinute <= result.startMinute) invalidArguments();
  return result;
}

function validateLabelArray(value, maximum) {
  if (!Array.isArray(value) || value.length > maximum) invalidArguments();
  const entries = value.map((entry) => validateSafeLabel(entry));
  if (new Set(entries.map((entry) => entry.normalize('NFC').toLocaleLowerCase())).size !== entries.length) invalidArguments();
  return entries;
}

function validateMoneyBound(value) {
  const result = exactObject(value, new Set(['amountMinor', 'currency']), ['amountMinor', 'currency']);
  finiteInteger(result.amountMinor, 0, MAX_MONEY_MINOR);
  nonEmptyText(result.currency, 3, /^[A-Za-z]{3}$/);
  return result;
}

function validatePricePolicy(value) {
  const result = exactObject(value, new Set(['maximumTotal', 'taxIncluded', 'maximumDeposit']));
  optional(result.maximumTotal, validateMoneyBound);
  if (result.taxIncluded !== undefined && typeof result.taxIncluded !== 'boolean') invalidArguments();
  optional(result.maximumDeposit, validateMoneyBound);
  return result;
}

function validateCancellationPolicy(value) {
  const result = exactObject(value, new Set(['deadline', 'allowUnknown']));
  optional(result.deadline, instant);
  if (result.allowUnknown !== undefined && typeof result.allowUnknown !== 'boolean') invalidArguments();
  return result;
}

function validateHotelTemplate(value) {
  const result = exactObject(value, new Set([
    'kind', 'checkInAt', 'checkOutAt', 'roomCount', 'guestCount', 'bedRequirement', 'requiredAmenities',
    'preferredAmenities', 'price', 'cancellation',
  ]), [
    'kind', 'checkInAt', 'checkOutAt', 'roomCount', 'guestCount', 'bedRequirement', 'requiredAmenities',
    'preferredAmenities', 'price', 'cancellation',
  ]);
  if (result.kind !== 'hotel') invalidArguments();
  const checkInAt = instant(result.checkInAt);
  const checkOutAt = instant(result.checkOutAt);
  if (Date.parse(checkOutAt) <= Date.parse(checkInAt)) invalidArguments();
  finiteInteger(result.roomCount, 1, 10);
  finiteInteger(result.guestCount, 1, 30);
  enumValue(result.bedRequirement, ['king', 'queen', 'double', 'twin', 'any']);
  validateLabelArray(result.requiredAmenities, 12);
  validateLabelArray(result.preferredAmenities, 12);
  validatePricePolicy(result.price);
  validateCancellationPolicy(result.cancellation);
  return result;
}

function validateRestaurantTemplate(value) {
  const result = exactObject(value, new Set([
    'kind', 'reservationAt', 'partySize', 'requiredSeating', 'preferredSeating', 'dietaryRequirements', 'price', 'cancellation',
  ]), [
    'kind', 'reservationAt', 'partySize', 'requiredSeating', 'dietaryRequirements', 'price', 'cancellation',
  ]);
  if (result.kind !== 'restaurant') invalidArguments();
  instant(result.reservationAt);
  finiteInteger(result.partySize, 1, 30);
  enumValue(result.requiredSeating, ['indoor', 'outdoor', 'either']);
  optional(result.preferredSeating, (entry) => enumValue(entry, ['indoor', 'outdoor']));
  validateLabelArray(result.dietaryRequirements, 12);
  validatePricePolicy(result.price);
  validateCancellationPolicy(result.cancellation);
  return result;
}

function validateSafeCampaignSpec(value) {
  const result = exactObject(value, new Set([
    'schemaVersion', 'category', 'intent', 'timezone', 'location', 'radiusMeters', 'preferredLanguage',
    'callBudget', 'timeBudget', 'contactWindow', 'template',
  ]), [
    'schemaVersion', 'category', 'intent', 'timezone', 'location', 'radiusMeters', 'preferredLanguage',
    'callBudget', 'timeBudget', 'contactWindow', 'template',
  ]);
  if (result.schemaVersion !== 1) invalidArguments();
  const category = enumValue(result.category, ['hotel', 'restaurant']);
  enumValue(result.intent, ['verification', 'reservation']);
  nonEmptyText(result.timezone, 80, /^[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)+$/);
  validateLocation(result.location);
  finiteInteger(result.radiusMeters, 100, 50_000);
  enumValue(result.preferredLanguage, ['en', 'vi']);
  const callBudget = exactObject(result.callBudget, new Set(['maxAttempts', 'maxTotalCallDurationMs', 'allowBusyOrNoAnswerRetry']), [
    'maxAttempts', 'maxTotalCallDurationMs', 'allowBusyOrNoAnswerRetry',
  ]);
  finiteInteger(callBudget.maxAttempts, 1, 10);
  finiteInteger(callBudget.maxTotalCallDurationMs, 30_000, 1_800_000);
  if (typeof callBudget.allowBusyOrNoAnswerRetry !== 'boolean') invalidArguments();
  const timeBudget = exactObject(result.timeBudget, new Set(['maxWallClockMs']), ['maxWallClockMs']);
  finiteInteger(timeBudget.maxWallClockMs, 60_000, 86_400_000);
  validateContactWindow(result.contactWindow);
  if (category === 'hotel') validateHotelTemplate(result.template);
  else validateRestaurantTemplate(result.template);
  return result;
}

function validateToolArguments(name, value) {
  if (!TOOL_NAMES.has(name)) {
    const error = new Error('The Local Concierge tool is not allowlisted.');
    error.code = 'local_concierge_tool_not_allowed';
    throw error;
  }
  switch (name) {
    case 'call_direct_number_from_user_message': {
      return exactObject(value, new Set(), []);
    }
    case 'create_campaign': {
      const result = exactObject(value, new Set(['spec']), ['spec']);
      validateSafeCampaignSpec(result.spec);
      return result;
    }
    case 'start_campaign': {
      const result = exactObject(value, new Set(['campaignId', 'authorityId']), ['campaignId', 'authorityId']);
      identifierValue(result.campaignId);
      identifierValue(result.authorityId);
      return result;
    }
    case 'decide_commit': {
      const result = exactObject(value, new Set(['campaignId', 'decisionId', 'decision']), ['campaignId', 'decisionId', 'decision']);
      identifierValue(result.campaignId);
      identifierValue(result.decisionId);
      enumValue(result.decision, ['approve', 'decline']);
      return result;
    }
    case 'wait_for_campaign': {
      const result = exactObject(value, new Set(['campaignId', 'cursor', 'timeoutMs']), ['campaignId']);
      identifierValue(result.campaignId);
      optional(result.cursor, (entry) => finiteInteger(entry, 0, Number.MAX_SAFE_INTEGER));
      optional(result.timeoutMs, (entry) => finiteInteger(entry, 100, 25_000));
      return result;
    }
    default: {
      const result = exactObject(value, new Set(['campaignId']), ['campaignId']);
      identifierValue(result.campaignId);
      return result;
    }
  }
}

function requestId(value) {
  const id = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  // The host derives idempotency from this stable JSON-RPC id. Do not create a
  // random fallback: that would turn a provider retry into another mutation.
  // Unlike invalid startup environment, a malformed peer request must not
  // terminate the stdio sidecar and turn one bad call into a provider-wide
  // availability failure.
  if (!id || id.length > 128 || !/^[\x21-\x7e]+$/.test(id)) invalidArguments('The MCP request id is invalid.');
  return id;
}

async function boundedResponseText(response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel('Local Concierge MCP response exceeds its size limit.').catch(() => undefined);
        throw new Error('Local Concierge returned too much data.');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    if (error instanceof Error && error.message === 'Local Concierge returned too much data.') throw error;
    throw new Error('Local Concierge returned an invalid response.');
  } finally {
    reader.releaseLock();
  }
}

async function callBridge(name, rawArguments, id, meta) {
  const argumentsValue = validateToolArguments(name, rawArguments ?? {});
  const token = await turnToken(meta);
  const body = JSON.stringify({ tool: name, arguments: argumentsValue });
  if (Buffer.byteLength(body, 'utf8') > MAX_REQUEST_BYTES) invalidArguments('The Local Concierge tool input is too large.');
  let response;
  try {
    response = await fetch(`${ORIGIN}${BRIDGE_PATH}`, {
      method: 'POST',
      // The capability token is meaningful only to the fixed loopback host.
      // Never follow a route-controlled redirect to another origin.
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        'x-cortex-local-concierge-token': token,
        'x-cortex-local-concierge-mcp-request-id': requestId(id),
      },
      body,
      signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
    });
  } catch {
    throw new Error('The Local Concierge host bridge is unavailable.');
  }
  const text = await boundedResponseText(response);
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error('Local Concierge returned an invalid response.'); }
  if (!isPlainObject(payload) || payload.ok !== true || !('result' in payload)) {
    throw new Error(typeof payload?.error === 'string' ? payload.error : 'Local Concierge request failed.');
  }
  return payload.result;
}

const server = new Server(
  { name: 'cortex-local-concierge', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  try {
    // MCP SDK strips the JSON-RPC envelope from `request`; the stable request
    // id lives in the handler extra and is forwarded so the host can derive an
    // action-specific idempotency key. Never invent a random fallback here.
    const result = await callBridge(request.params.name, request.params.arguments, extra.requestId, request.params._meta);
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (error) {
    return {
      isError: true,
      content: [{
        type: 'text',
        text: error instanceof Error ? error.message : 'Local Concierge request failed.',
      }],
    };
  }
});

await server.connect(new StdioServerTransport());
