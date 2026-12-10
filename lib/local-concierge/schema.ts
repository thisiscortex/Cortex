import { createHash } from 'node:crypto';
import {
  LOCAL_CONCIERGE_SCHEMA_VERSION,
  type CampaignLocation,
  type CampaignSpec,
  type CampaignTemplate,
  type CancellationPolicy,
  type GenericVerificationTemplate,
  type HotelTemplate,
  type LocalConciergeCategory,
  type MoneyBound,
  type PricePolicy,
  type RestaurantTemplate,
  type ServiceVerificationTemplate,
  type VerificationCriterion,
  type VerificationQuestion,
} from './types';

export class LocalConciergeSchemaError extends Error {
  constructor(message: string, readonly code = 'local_concierge_invalid_input') {
    super(message);
    this.name = 'LocalConciergeSchemaError';
  }
}

export type SchemaResult<T> = { ok: true; value: T } | { ok: false; error: LocalConciergeSchemaError };

const RECORD = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${label} must be an object.`);
  return value as Record<string, unknown>;
};

// `Date.parse` normalizes some invalid wall-clock values (for example,
// 2026-02-30) instead of rejecting them. Campaign dates are material booking
// terms, so validate every calendar/time component before using it as an
// instant. Keep captures numeric and non-global so this helper is safe for
// every parser invocation.
const ISO_INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|([+-])(\d{2}):(\d{2}))$/;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * Validate a material ISO-8601 instant without relying on Date.parse's
 * overflow normalization.  This is shared by campaign, evidence, authority,
 * and persisted-state validation so one boundary cannot accept a date another
 * boundary would reject.
 */
export function isValidLocalConciergeInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false;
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
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day >= 1 && day <= daysInMonth && Number.isFinite(Date.parse(value));
}

function invalid(message: string): LocalConciergeSchemaError {
  return new LocalConciergeSchemaError(message);
}

function exact(value: unknown, allowed: readonly string[], required: readonly string[], label: string): Record<string, unknown> {
  const record = RECORD(value, label);
  for (const key of Object.keys(record)) if (!allowed.includes(key)) throw invalid(`${label} contains an unsupported field.`);
  for (const key of required) if (!(key in record)) throw invalid(`${label} is missing ${key}.`);
  return record;
}

function text(value: unknown, label: string, maximum: number, pattern?: RegExp): string {
  if (typeof value !== 'string') throw invalid(`${label} must be text.`);
  const clean = value.trim();
  if (!clean || clean.length > maximum || /[\u0000-\u001f\u007f]/.test(clean) || (pattern && !pattern.test(clean))) {
    throw invalid(`${label} is invalid.`);
  }
  return clean;
}

function optionalText(value: unknown, label: string, maximum: number, pattern?: RegExp): string | undefined {
  return value === undefined ? undefined : text(value, label, maximum, pattern);
}

function integer(value: unknown, label: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) throw invalid(`${label} is invalid.`);
  return value as number;
}

function finite(value: unknown, label: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) throw invalid(`${label} is invalid.`);
  return value;
}

function bool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw invalid(`${label} must be true or false.`);
  return value;
}

function instant(value: unknown, label: string): string {
  const result = text(value, label, 48, ISO_INSTANT_PATTERN);
  if (!isValidLocalConciergeInstant(result)) throw invalid(`${label} is invalid.`);
  return result;
}

function noUrl(value: string, label: string): string {
  if (/\b(?:https?:\/\/|www\.)/i.test(value) || /(?:^|\s)(?:file|tel|data|javascript):/i.test(value)) {
    throw invalid(`${label} cannot contain a URL or URI.`);
  }
  return value;
}

function safeLabel(value: unknown, label: string, maximum = 120): string {
  return noUrl(text(value, label, maximum, /^[\p{L}\p{N}][\p{L}\p{N}\s,.'&()/_-]*$/u), label);
}

function arrayOf<T>(value: unknown, label: string, min: number, max: number, parser: (entry: unknown, index: number) => T): T[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw invalid(`${label} is invalid.`);
  return value.map(parser);
}

function unique(values: string[], label: string): string[] {
  if (new Set(values.map((value) => value.toLowerCase())).size !== values.length) throw invalid(`${label} contains duplicates.`);
  return values;
}

function countryCode(value: unknown): string {
  return text(value, 'countryCode', 2, /^[A-Za-z]{2}$/).toUpperCase();
}

function coordinates(value: unknown, label: string): { latitude: number; longitude: number } {
  const item = exact(value, ['latitude', 'longitude'], ['latitude', 'longitude'], label);
  return { latitude: finite(item.latitude, 'latitude', -90, 90), longitude: finite(item.longitude, 'longitude', -180, 180) };
}

function parseLocation(value: unknown): CampaignLocation {
  const record = RECORD(value, 'location');
  const kind = text(record.kind, 'location.kind', 40, /^(explicit_area|coordinates|approved_current_location)$/);
  if (kind === 'explicit_area') {
    const item = exact(record, ['kind', 'label', 'countryCode', 'coordinates'], ['kind', 'label', 'countryCode'], 'location');
    return {
      kind,
      label: safeLabel(item.label, 'location.label', 256),
      countryCode: countryCode(item.countryCode),
      ...(item.coordinates === undefined ? {} : { coordinates: coordinates(item.coordinates, 'location.coordinates') }),
    };
  }
  if (kind === 'coordinates') {
    const item = exact(record, ['kind', 'latitude', 'longitude', 'label', 'countryCode'], ['kind', 'latitude', 'longitude', 'countryCode'], 'location');
    return {
      kind,
      latitude: finite(item.latitude, 'location.latitude', -90, 90),
      longitude: finite(item.longitude, 'location.longitude', -180, 180),
      ...(item.label === undefined ? {} : { label: safeLabel(item.label, 'location.label', 256) }),
      countryCode: countryCode(item.countryCode),
    };
  }
  const item = exact(record, ['kind', 'approvedAt', 'latitude', 'longitude', 'countryCode'], ['kind', 'approvedAt', 'latitude', 'longitude', 'countryCode'], 'location');
  return {
    kind: 'approved_current_location',
    approvedAt: integer(item.approvedAt, 'location.approvedAt', 0, Number.MAX_SAFE_INTEGER),
    latitude: finite(item.latitude, 'location.latitude', -90, 90),
    longitude: finite(item.longitude, 'location.longitude', -180, 180),
    countryCode: countryCode(item.countryCode),
  };
}

function money(value: unknown, label: string): MoneyBound {
  const item = exact(value, ['amountMinor', 'currency'], ['amountMinor', 'currency'], label);
  return {
    amountMinor: integer(item.amountMinor, `${label}.amountMinor`, 0, 9_999_999_999),
    currency: text(item.currency, `${label}.currency`, 3, /^[A-Za-z]{3}$/).toUpperCase(),
  };
}

function pricePolicy(value: unknown, label: string): PricePolicy {
  const item = exact(value, ['maximumTotal', 'taxIncluded', 'maximumDeposit'], [], label);
  return {
    ...(item.maximumTotal === undefined ? {} : { maximumTotal: money(item.maximumTotal, `${label}.maximumTotal`) }),
    ...(item.taxIncluded === undefined ? {} : { taxIncluded: bool(item.taxIncluded, `${label}.taxIncluded`) }),
    ...(item.maximumDeposit === undefined ? {} : { maximumDeposit: money(item.maximumDeposit, `${label}.maximumDeposit`) }),
  };
}

function cancellation(value: unknown, label: string): CancellationPolicy {
  const item = exact(value, ['deadline', 'allowUnknown'], [], label);
  return {
    ...(item.deadline === undefined ? {} : { deadline: instant(item.deadline, `${label}.deadline`) }),
    ...(item.allowUnknown === undefined ? {} : { allowUnknown: bool(item.allowUnknown, `${label}.allowUnknown`) }),
  };
}

function protectedName(value: unknown, label: string): string | undefined {
  return value === undefined ? undefined : text(value, label, 120, /^[\p{L}][\p{L}\p{M}\s.'-]*$/u);
}

function protectedPhone(value: unknown, label: string): string | undefined {
  return value === undefined ? undefined : text(value, label, 32, /^\+?[0-9][0-9\s().-]{6,30}$/);
}

function parseHotel(value: unknown): HotelTemplate {
  const item = exact(value, [
    'kind', 'checkInAt', 'checkOutAt', 'roomCount', 'guestCount', 'bedRequirement',
    'requiredAmenities', 'preferredAmenities', 'price', 'cancellation', 'guestName', 'callbackNumber',
  ], ['kind', 'checkInAt', 'checkOutAt', 'roomCount', 'guestCount', 'bedRequirement', 'requiredAmenities', 'preferredAmenities', 'price', 'cancellation'], 'template');
  if (item.kind !== 'hotel') throw invalid('template.kind does not match category.');
  const checkInAt = instant(item.checkInAt, 'template.checkInAt');
  const checkOutAt = instant(item.checkOutAt, 'template.checkOutAt');
  if (Date.parse(checkOutAt) <= Date.parse(checkInAt)) throw invalid('template.checkOutAt must be after checkInAt.');
  return {
    kind: 'hotel', checkInAt, checkOutAt,
    roomCount: integer(item.roomCount, 'template.roomCount', 1, 10),
    guestCount: integer(item.guestCount, 'template.guestCount', 1, 30),
    bedRequirement: text(item.bedRequirement, 'template.bedRequirement', 10, /^(king|queen|double|twin|any)$/) as HotelTemplate['bedRequirement'],
    requiredAmenities: unique(arrayOf(item.requiredAmenities, 'template.requiredAmenities', 0, 12, (entry) => safeLabel(entry, 'amenity', 64)), 'template.requiredAmenities'),
    preferredAmenities: unique(arrayOf(item.preferredAmenities, 'template.preferredAmenities', 0, 12, (entry) => safeLabel(entry, 'amenity', 64)), 'template.preferredAmenities'),
    price: pricePolicy(item.price, 'template.price'),
    cancellation: cancellation(item.cancellation, 'template.cancellation'),
    ...(protectedName(item.guestName, 'template.guestName') ? { guestName: protectedName(item.guestName, 'template.guestName')! } : {}),
    ...(protectedPhone(item.callbackNumber, 'template.callbackNumber') ? { callbackNumber: protectedPhone(item.callbackNumber, 'template.callbackNumber')! } : {}),
  };
}

function parseRestaurant(value: unknown): RestaurantTemplate {
  const item = exact(value, [
    'kind', 'reservationAt', 'partySize', 'requiredSeating', 'preferredSeating', 'dietaryRequirements',
    'price', 'cancellation', 'guestName', 'callbackNumber',
  ], ['kind', 'reservationAt', 'partySize', 'requiredSeating', 'dietaryRequirements', 'price', 'cancellation'], 'template');
  if (item.kind !== 'restaurant') throw invalid('template.kind does not match category.');
  const preferredSeating = item.preferredSeating === undefined ? undefined : text(item.preferredSeating, 'template.preferredSeating', 10, /^(indoor|outdoor)$/) as 'indoor' | 'outdoor';
  return {
    kind: 'restaurant',
    reservationAt: instant(item.reservationAt, 'template.reservationAt'),
    partySize: integer(item.partySize, 'template.partySize', 1, 30),
    requiredSeating: text(item.requiredSeating, 'template.requiredSeating', 10, /^(indoor|outdoor|either)$/) as RestaurantTemplate['requiredSeating'],
    ...(preferredSeating ? { preferredSeating } : {}),
    dietaryRequirements: unique(arrayOf(item.dietaryRequirements, 'template.dietaryRequirements', 0, 12, (entry) => safeLabel(entry, 'dietary requirement', 64)), 'template.dietaryRequirements'),
    price: pricePolicy(item.price, 'template.price'),
    cancellation: cancellation(item.cancellation, 'template.cancellation'),
    ...(protectedName(item.guestName, 'template.guestName') ? { guestName: protectedName(item.guestName, 'template.guestName')! } : {}),
    ...(protectedPhone(item.callbackNumber, 'template.callbackNumber') ? { callbackNumber: protectedPhone(item.callbackNumber, 'template.callbackNumber')! } : {}),
  };
}

function parseQuestion(value: unknown, index: number): VerificationQuestion {
  const item = exact(value, ['id', 'prompt', 'required'], ['id', 'prompt', 'required'], `template.questions[${index}]`);
  return {
    id: text(item.id, 'question.id', 64, /^[a-z][a-z0-9._-]*$/),
    prompt: noUrl(text(item.prompt, 'question.prompt', 240), 'question.prompt'),
    required: bool(item.required, 'question.required'),
  };
}

function parseCriterion(value: unknown, index: number): VerificationCriterion {
  const item = exact(value, ['id', 'description'], ['id', 'description'], `template.successCriteria[${index}]`);
  return {
    id: text(item.id, 'criterion.id', 64, /^[a-z][a-z0-9._-]*$/),
    description: noUrl(text(item.description, 'criterion.description', 240), 'criterion.description'),
  };
}

function parseGeneric(value: unknown): GenericVerificationTemplate {
  const item = exact(value, ['kind', 'questions', 'successCriteria'], ['kind', 'questions', 'successCriteria'], 'template');
  if (item.kind !== 'generic_verification') throw invalid('template.kind does not match category.');
  const questions = arrayOf(item.questions, 'template.questions', 1, 8, parseQuestion);
  const successCriteria = arrayOf(item.successCriteria, 'template.successCriteria', 1, 8, parseCriterion);
  unique(questions.map((question) => question.id), 'template.questions');
  unique(successCriteria.map((criterion) => criterion.id), 'template.successCriteria');
  return { kind: 'generic_verification', questions, successCriteria };
}

function parseService(value: unknown, kind: 'gas_service' | 'vehicle_service'): ServiceVerificationTemplate {
  const item = exact(value, ['kind', 'service', 'questions', 'successCriteria'], ['kind', 'service', 'questions', 'successCriteria'], 'template');
  if (item.kind !== kind) throw invalid('template.kind does not match category.');
  const questions = arrayOf(item.questions, 'template.questions', 1, 8, parseQuestion);
  const successCriteria = arrayOf(item.successCriteria, 'template.successCriteria', 1, 8, parseCriterion);
  unique(questions.map((question) => question.id), 'template.questions');
  unique(successCriteria.map((criterion) => criterion.id), 'template.successCriteria');
  return { kind, service: safeLabel(item.service, 'template.service', 120), questions, successCriteria };
}

function parseTemplate(value: unknown, category: LocalConciergeCategory): CampaignTemplate {
  switch (category) {
    case 'hotel': return parseHotel(value);
    case 'restaurant': return parseRestaurant(value);
    case 'generic_verification': return parseGeneric(value);
    case 'gas_service': return parseService(value, 'gas_service');
    case 'vehicle_service': return parseService(value, 'vehicle_service');
  }
}

function parseCaller(value: unknown): CampaignSpec['caller'] | undefined {
  if (value === undefined) return undefined;
  const item = exact(value, ['displayName', 'callbackNumber'], [], 'caller');
  const displayName = protectedName(item.displayName, 'caller.displayName');
  const callbackNumber = protectedPhone(item.callbackNumber, 'caller.callbackNumber');
  if (!displayName && !callbackNumber) throw invalid('caller must contain a protected identity field.');
  return { ...(displayName ? { displayName } : {}), ...(callbackNumber ? { callbackNumber } : {}) };
}

/** Strict parser for a host/UI CampaignSpec. MCP input uses the narrower parser below. */
export function parseCampaignSpec(value: unknown): CampaignSpec {
  const item = exact(value, [
    'schemaVersion', 'category', 'intent', 'timezone', 'location', 'radiusMeters',
    'preferredLanguage', 'callBudget', 'timeBudget', 'contactWindow', 'caller', 'template',
  ], ['schemaVersion', 'category', 'intent', 'timezone', 'location', 'radiusMeters', 'preferredLanguage', 'callBudget', 'timeBudget', 'contactWindow', 'template'], 'campaign spec');
  if (item.schemaVersion !== LOCAL_CONCIERGE_SCHEMA_VERSION) throw invalid('campaign spec schemaVersion is unsupported.');
  const category = text(item.category, 'category', 32, /^(hotel|restaurant|vehicle_service|gas_service|generic_verification)$/) as LocalConciergeCategory;
  const intent = text(item.intent, 'intent', 16, /^(verification|reservation)$/) as CampaignSpec['intent'];
  if (intent === 'reservation' && category !== 'hotel' && category !== 'restaurant') throw invalid('Only hotels and restaurants support reservation intent.');
  const callBudget = exact(item.callBudget, ['maxAttempts', 'maxTotalCallDurationMs', 'allowBusyOrNoAnswerRetry'], ['maxAttempts', 'maxTotalCallDurationMs', 'allowBusyOrNoAnswerRetry'], 'callBudget');
  const timeBudget = exact(item.timeBudget, ['maxWallClockMs'], ['maxWallClockMs'], 'timeBudget');
  const contactWindowInput = RECORD(item.contactWindow, 'contactWindow');
  const contactKind = text(contactWindowInput.kind, 'contactWindow.kind', 32, /^(anytime|local_window)$/);
  const contactWindow = contactKind === 'anytime'
    ? (() => { exact(contactWindowInput, ['kind'], ['kind'], 'contactWindow'); return { kind: 'anytime' as const }; })()
    : (() => {
        const window = exact(contactWindowInput, ['kind', 'startMinute', 'endMinute'], ['kind', 'startMinute', 'endMinute'], 'contactWindow');
        const startMinute = integer(window.startMinute, 'contactWindow.startMinute', 0, 1_439);
        const endMinute = integer(window.endMinute, 'contactWindow.endMinute', 1, 1_440);
        if (endMinute <= startMinute) throw invalid('contactWindow endMinute must be after startMinute.');
        return { kind: 'local_window' as const, startMinute, endMinute };
      })();
  return {
    schemaVersion: LOCAL_CONCIERGE_SCHEMA_VERSION,
    category,
    intent,
    timezone: text(item.timezone, 'timezone', 80, /^[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)+$/),
    location: parseLocation(item.location),
    radiusMeters: integer(item.radiusMeters, 'radiusMeters', 100, 50_000),
    preferredLanguage: text(item.preferredLanguage, 'preferredLanguage', 2, /^(en|vi)$/) as CampaignSpec['preferredLanguage'],
    callBudget: {
      maxAttempts: integer(callBudget.maxAttempts, 'callBudget.maxAttempts', 1, 10),
      maxTotalCallDurationMs: integer(callBudget.maxTotalCallDurationMs, 'callBudget.maxTotalCallDurationMs', 30_000, 1_800_000),
      allowBusyOrNoAnswerRetry: bool(callBudget.allowBusyOrNoAnswerRetry, 'callBudget.allowBusyOrNoAnswerRetry'),
    },
    timeBudget: { maxWallClockMs: integer(timeBudget.maxWallClockMs, 'timeBudget.maxWallClockMs', 60_000, 86_400_000) },
    contactWindow,
    ...(parseCaller(item.caller) ? { caller: parseCaller(item.caller) } : {}),
    template: parseTemplate(item.template, category),
  };
}

/**
 * MCP-facing input has deliberately no protected caller identity, callback
 * number, guest name, generic prompts/questions or service templates. It is
 * only enough to create a search/authority proposal for hotels/restaurants.
 */
export function parseMcpCampaignSpec(value: unknown): CampaignSpec {
  const spec = parseCampaignSpec(value);
  if (spec.category !== 'hotel' && spec.category !== 'restaurant') {
    throw new LocalConciergeSchemaError('This Local Concierge category requires a reviewed host UI workflow.', 'local_concierge_mcp_category_not_allowed');
  }
  if (spec.caller || ('guestName' in spec.template && spec.template.guestName) || ('callbackNumber' in spec.template && spec.template.callbackNumber)) {
    throw new LocalConciergeSchemaError('Protected caller and guest details cannot be supplied through Local Concierge MCP.', 'local_concierge_mcp_pii_not_allowed');
  }
  return spec;
}

export function validateCampaignSpec(value: unknown): SchemaResult<CampaignSpec> {
  try { return { ok: true, value: parseCampaignSpec(value) }; }
  catch (error) { return { ok: false, error: error instanceof LocalConciergeSchemaError ? error : invalid('campaign spec is invalid.') }; }
}

/** Stable hash for exact authority/decision binding; never accepts raw callee transcript. */
export function campaignTermsHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
