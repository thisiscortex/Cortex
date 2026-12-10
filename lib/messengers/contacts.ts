/**
 * People an auto-reply bot must not answer, and people an agent asks it to
 * message. Pure and client-safe: the settings route, the panels' editors, the
 * MCP tools and the verifier all use the same normalization, so a number typed
 * as "+1 415-555-0132" or "14155550132" is one and the same entry.
 *
 * Stored forms:
 * - WhatsApp: the international number as digits only ("14155550132").
 * - Telegram: "+<digits>" for a phone, "@name" (lower case) for a username and
 *   "id:<n>" for a numeric user id.
 */

export const MAX_BLACKLIST_ENTRIES = 200;

/** Who an auto-reply bot answers: everyone by default, or only an allowlist. */
export type ReplyMode = 'all' | 'only';
export const REPLY_MODES: readonly ReplyMode[] = ['all', 'only'];
export function normalizeReplyMode(value: unknown): ReplyMode {
  return value === 'only' ? 'only' : 'all';
}
const MIN_PHONE_DIGITS = 8;
const MAX_PHONE_DIGITS = 15;

export class ContactError extends Error {
  constructor(message: string, readonly code = 'invalid_contact') {
    super(message);
    this.name = 'ContactError';
  }
}

/** Country calling codes for the time zones people most often run Cortex in. */
const COUNTRY_CODE_BY_TIME_ZONE: Record<string, string> = {
  'Asia/Ho_Chi_Minh': '84', 'Asia/Saigon': '84', 'Asia/Bangkok': '66', 'Asia/Singapore': '65', 'Asia/Kuala_Lumpur': '60',
  'Asia/Jakarta': '62', 'Asia/Manila': '63', 'Asia/Tokyo': '81', 'Asia/Seoul': '82', 'Asia/Shanghai': '86',
  'Asia/Hong_Kong': '852', 'Asia/Taipei': '886', 'Asia/Kolkata': '91', 'Asia/Calcutta': '91', 'Asia/Dubai': '971',
  'Europe/London': '44', 'Europe/Paris': '33', 'Europe/Berlin': '49', 'Europe/Madrid': '34', 'Europe/Rome': '39',
  'Europe/Amsterdam': '31', 'Europe/Zurich': '41', 'Australia/Sydney': '61', 'Australia/Melbourne': '61',
  'America/New_York': '1', 'America/Chicago': '1', 'America/Denver': '1', 'America/Los_Angeles': '1', 'America/Toronto': '1',
};

/** The calling code to assume for a number written without one, from the machine's time zone. */
export function defaultCountryCode(timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone): string | null {
  return COUNTRY_CODE_BY_TIME_ZONE[timeZone] ?? null;
}

/**
 * A phone number as international digits. "+" or "00" mark an international
 * number; a single leading "0" is a national number and takes `countryCode`.
 */
export function normalizePhone(input: unknown, countryCode: string | null = defaultCountryCode()): string {
  if (typeof input !== 'string') throw new ContactError('A phone number must be text.');
  const raw = input.trim();
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits || /[^\d\s().+-]/.test(raw)) throw new ContactError(`"${raw.slice(0, 40)}" is not a phone number.`);
  let international: string;
  if (raw.startsWith('+')) international = digits;
  else if (digits.startsWith('00')) international = digits.slice(2);
  else if (digits.startsWith('0')) {
    if (!countryCode) {
      throw new ContactError(`"${raw}" is a national number and the country is unknown. Write it with the country code (for example +1…) or pass countryCode.`, 'country_code_required');
    }
    international = countryCode + digits.replace(/^0+/, '');
  } else international = digits;
  if (international.length < MIN_PHONE_DIGITS || international.length > MAX_PHONE_DIGITS) {
    throw new ContactError(`"${raw}" does not look like a valid phone number (${MIN_PHONE_DIGITS}-${MAX_PHONE_DIGITS} digits with the country code).`);
  }
  return international;
}

export function normalizeCountryCode(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const digits = String(value).replace(/^\+/, '');
  if (!/^[1-9]\d{0,3}$/.test(digits)) throw new ContactError('countryCode must be a calling code such as 1 or +44.');
  return digits;
}

export type TelegramRef =
  | { kind: 'phone'; value: string }
  | { kind: 'username'; value: string }
  | { kind: 'id'; value: string };

/** One Telegram person: "@name", "id:123", or a phone number. */
export function parseTelegramRef(input: unknown, countryCode: string | null = defaultCountryCode()): TelegramRef {
  if (typeof input !== 'string') throw new ContactError('A Telegram contact must be text.');
  const raw = input.trim();
  const username = /^@?([A-Za-z][A-Za-z0-9_]{4,31})$/.exec(raw);
  if (username && (raw.startsWith('@') || /[A-Za-z_]/.test(raw))) return { kind: 'username', value: `@${username[1].toLowerCase()}` };
  const id = /^id:(\d{1,20})$/i.exec(raw);
  if (id) return { kind: 'id', value: `id:${id[1]}` };
  return { kind: 'phone', value: `+${normalizePhone(raw, countryCode)}` };
}

/** The stored form for a blacklist entry of `platform`. */
export function normalizeBlacklistEntry(platform: 'whatsapp' | 'telegram', input: unknown, countryCode: string | null = defaultCountryCode()): string {
  return platform === 'whatsapp' ? normalizePhone(input, countryCode) : parseTelegramRef(input, countryCode).value;
}

/** Tolerant read of a stored list: invalid entries are dropped, the rest de-duplicated in order. */
export function normalizeBlacklist(platform: 'whatsapp' | 'telegram', value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    try {
      const normalized = normalizeBlacklistEntry(platform, entry, null);
      if (!out.includes(normalized)) out.push(normalized);
    } catch { /* an unreadable entry is ignored rather than failing the whole read */ }
    if (out.length >= MAX_BLACKLIST_ENTRIES) break;
  }
  return out;
}

/** Applies add/remove (or a full replacement) to a list, with strict validation. */
export function changeBlacklist(
  platform: 'whatsapp' | 'telegram',
  current: readonly string[],
  change: { add?: unknown; remove?: unknown; set?: unknown; countryCode?: string | null },
): string[] {
  const parse = (values: unknown) => {
    if (!Array.isArray(values) || values.length > MAX_BLACKLIST_ENTRIES) throw new ContactError('Expected a short list of contacts.');
    return values.map((value) => normalizeBlacklistEntry(platform, value, change.countryCode ?? defaultCountryCode()));
  };
  let next = change.set !== undefined ? [...new Set(parse(change.set))] : [...current];
  if (change.add !== undefined) for (const entry of parse(change.add)) if (!next.includes(entry)) next.push(entry);
  if (change.remove !== undefined) {
    const drop = new Set(parse(change.remove));
    next = next.filter((entry) => !drop.has(entry));
  }
  if (next.length > MAX_BLACKLIST_ENTRIES) throw new ContactError(`At most ${MAX_BLACKLIST_ENTRIES} contacts can be on the list.`);
  return next;
}
