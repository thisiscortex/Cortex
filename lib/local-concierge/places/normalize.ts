import crypto from 'node:crypto';
import type { SearchCoordinates } from './types';

const COUNTRY_CALLING_CODE: Readonly<Record<string, string>> = {
  AU: '61', CA: '1', DE: '49', ES: '34', FR: '33', GB: '44', ID: '62',
  IN: '91', JP: '81', KR: '82', MY: '60', NZ: '64', PH: '63', SG: '65',
  TH: '66', US: '1', VN: '84',
};

/** This is intentionally a conservative normalizer, not a replacement for a
 * region-aware phone-number library. It returns null on ambiguity rather than
 * presenting a possibly wrong business number as callable. */
export function normalizePublicBusinessPhone(raw: unknown, countryCode: string | null): string | null {
  if (typeof raw !== 'string' || raw.length > 128) return null;
  const cleaned = raw.trim().replace(/(?:ext\.?|x)\s*\d+$/i, '').replace(/[\s().\-]/g, '');
  if (!cleaned || /[^+\d]/.test(cleaned)) return null;
  let digits: string;
  if (cleaned.startsWith('+')) {
    digits = cleaned.slice(1);
  } else if (cleaned.startsWith('00')) {
    digits = cleaned.slice(2);
  } else {
    const code = countryCode ? COUNTRY_CALLING_CODE[countryCode.toUpperCase()] : null;
    if (!code) return null;
    const local = cleaned.replace(/^0+/, '');
    if (!local) return null;
    digits = `${code}${local}`;
  }
  if (!/^\d{8,15}$/.test(digits)) return null;
  // Emergency and common service short codes cannot survive the length gate,
  // but reserve known prefixes that are not public business destinations.
  if (/^(?:112|911|999|115)$/.test(digits)) return null;
  return `+${digits}`;
}

export function maskedPhone(value: string | null): string | null {
  if (!value || value.length < 5) return null;
  return `${value.slice(0, Math.min(3, value.length - 4))}••••${value.slice(-4)}`;
}

/**
 * A URL is public-facing candidate data, not a protected phone carrier. Some
 * providers or fixtures can place an otherwise valid business phone number in
 * a query/path (including percent-encoded form); omit that URL rather than
 * leaking the raw dial target through a snapshot, event, or MCP result.
 *
 * This intentionally errs on the private side for opaque URLs containing a
 * long number. Search and calling do not require a website/maps link.
 */
export function containsUnmaskedPhoneLikeValue(value: string): boolean {
  const decoded = decodeUrlComponentSafely(value);
  return /(?:\+|00)?\d(?:[\s().-]*\d){7,14}/.test(decoded);
}

export function redactPhoneBearingPublicUrl(value: string | null, protectedPhone: string | null = null): string | null {
  if (!value || containsUnmaskedPhoneLikeValue(value)) return null;
  if (!protectedPhone) return value;
  const dialDigits = protectedPhone.replace(/\D/g, '');
  if (dialDigits.length < 8) return null;
  const decodedDigits = decodeUrlComponentSafely(value).replace(/\D/g, '');
  return decodedDigits.includes(dialDigits) ? null : value;
}

function decodeUrlComponentSafely(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // The original form can still reveal an unescaped number; never throw
    // while projecting a public snapshot just because a provider URL is bad.
    return value;
  }
}

/** The caller must provide a private state salt. Do not use a bare normalized
 * phone hash, which is reversible against a small local-number corpus. */
export function saltedPhoneHash(phone: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(phone).digest('hex');
}

export function validCoordinates(value: unknown): SearchCoordinates | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const latitude = Number(source.latitude);
  const longitude = Number(source.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

export function haversineMeters(left: SearchCoordinates, right: SearchCoordinates): number {
  const radians = Math.PI / 180;
  const lat = (right.latitude - left.latitude) * radians;
  const lng = (right.longitude - left.longitude) * radians;
  const a = Math.sin(lat / 2) ** 2
    + Math.cos(left.latitude * radians) * Math.cos(right.latitude * radians) * Math.sin(lng / 2) ** 2;
  return Math.round(6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}
