import crypto from 'node:crypto';
import {
  GOOGLE_PLACES_ATTRIBUTION,
  PlacesError,
  type LocalConciergeSearchCategory,
  type PlaceCandidate,
  type PlaceQuery,
  type PlacesAdapter,
  type PlacesSearchResult,
  type SearchArea,
} from './types';
import { haversineMeters, normalizePublicBusinessPhone, redactPhoneBearingPublicUrl, saltedPhoneHash, validCoordinates } from './normalize';
import { rankPlaceCandidates } from './ranking';

const GOOGLE_PLACES_BASE_URL = 'https://places.googleapis.com/v1';
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_PROVIDER_RESULTS = 20;

/** Explicit fields keep provider cost/data scope reviewable. A wildcard is
 * deliberately forbidden by the verifier and by the request helper below. */
export const GOOGLE_NEARBY_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.primaryType',
  'places.types',
  'places.formattedAddress',
  'places.location',
  'places.businessStatus',
  'places.currentOpeningHours',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
].join(',');

export const GOOGLE_AREA_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.addressComponents',
].join(',');

const CATEGORY_TYPES: Readonly<Record<LocalConciergeSearchCategory, readonly string[]>> = {
  hotel: ['hotel'],
  restaurant: ['restaurant'],
  vehicle_service: ['car_repair', 'car_wash'],
  gas_service: ['gas_station'],
  // A generic verification request must be narrowed into a provider review
  // before it can use a Nearby search; never query every nearby business.
  generic_verification: [],
};

export interface GooglePlacesAdapterOptions {
  apiKey?: string;
  /** Per-state private salt; only a hash reaches durable candidate state. */
  phoneHashSalt: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** A server-only Places API adapter. The constructor intentionally accepts the
 * key rather than reading it in a client module; callers should obtain it from
 * an environment/secret owner and never serialize this instance. */
export class GooglePlacesAdapter implements PlacesAdapter {
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: GooglePlacesAdapterOptions) {
    this.apiKey = String(options.apiKey || '').trim();
    this.fetchImpl = options.fetchImpl || fetch;
    this.now = options.now || Date.now;
    if (!options.phoneHashSalt || options.phoneHashSalt.length < 24) {
      throw new PlacesError('places_query_invalid', 'The local concierge phone hash salt is unavailable.');
    }
  }

  async resolveArea(input: { label: string; languageCode?: string; countryCode?: string | null; signal?: AbortSignal }): Promise<SearchArea> {
    const label = input.label.trim();
    if (!label || label.length > 256) throw new PlacesError('places_query_invalid', 'The requested area is invalid.');
    const payload = await this.request('places:searchText', {
      textQuery: label,
      pageSize: 1,
      ...(input.languageCode ? { languageCode: input.languageCode } : {}),
    }, GOOGLE_AREA_FIELD_MASK, input.signal);
    const place = array(payload.places)[0];
    const coordinates = validCoordinates(record(place).location);
    if (!coordinates) throw new PlacesError('places_response_invalid', 'Places could not resolve the requested area.');
    const components = array(record(place).addressComponents);
    const country = components
      .map(record)
      .find((item) => array(item.types).includes('country'));
    const countryCode = typeof country?.shortText === 'string' ? country.shortText.toUpperCase() : input.countryCode?.toUpperCase() || null;
    return {
      label: text(record(place).formattedAddress) || label,
      coordinates,
      // A location timezone API is a separate service/consent decision. Do not
      // pretend a map result establishes it; the campaign schema owns this.
      timezone: 'Etc/UTC',
      countryCode,
      source: 'explicit_area',
    };
  }

  async search(query: PlaceQuery, options: { signal?: AbortSignal } = {}): Promise<PlacesSearchResult> {
    const types = CATEGORY_TYPES[query.category];
    if (!types.length) {
      throw new PlacesError('places_query_invalid', 'This concierge category has no reviewed Places mapping.');
    }
    const result = await this.request('places:searchNearby', {
      includedTypes: [...types],
      maxResultCount: Math.min(MAX_PROVIDER_RESULTS, Math.max(1, query.maxResults)),
      rankPreference: 'DISTANCE',
      ...(query.languageCode ? { languageCode: query.languageCode } : {}),
      locationRestriction: {
        circle: {
          center: { latitude: query.area.coordinates.latitude, longitude: query.area.coordinates.longitude },
          radius: query.radiusMeters,
        },
      },
    }, GOOGLE_NEARBY_FIELD_MASK, options.signal);
    const candidates = array(result.places)
      .map((value) => this.mapPlace(record(value), query))
      .filter((candidate): candidate is PlaceCandidate => candidate !== null)
      .filter((candidate) => candidate.businessStatus !== 'permanently_closed')
      .filter((candidate) => candidate.normalizedPhone !== null)
      .slice(0, MAX_PROVIDER_RESULTS);
    const unique = deduplicateCandidates(candidates);
    return {
      candidates: rankPlaceCandidates(query, unique).slice(0, query.maxResults),
      attribution: GOOGLE_PLACES_ATTRIBUTION,
      exhaustedRadius: unique.length < Math.min(5, query.maxResults),
    };
  }

  async details(candidate: Pick<PlaceCandidate, 'providerPlaceId'>, options: { signal?: AbortSignal } = {}): Promise<Partial<PlaceCandidate>> {
    if (!/^[A-Za-z0-9_\-]+$/.test(candidate.providerPlaceId) || candidate.providerPlaceId.length > 512) {
      throw new PlacesError('places_query_invalid', 'The candidate identifier is invalid.');
    }
    const payload = await this.request(`places/${encodeURIComponent(candidate.providerPlaceId)}`, undefined, GOOGLE_NEARBY_FIELD_MASK.replace(/places\./g, ''), options.signal, 'GET');
    const raw = record(payload);
    const phone = normalizePublicBusinessPhone(
      text(raw.internationalPhoneNumber) || text(raw.nationalPhoneNumber),
      null,
    );
    return {
      normalizedPhone: phone,
      phoneDisplay: phone ? text(raw.nationalPhoneNumber) || text(raw.internationalPhoneNumber) || phone : null,
      phoneHash: phone ? saltedPhoneHash(phone, this.options.phoneHashSalt) : null,
    };
  }

  private async request(
    path: string,
    body: Record<string, unknown> | undefined,
    fieldMask: string,
    externalSignal?: AbortSignal,
    method: 'POST' | 'GET' = 'POST',
  ): Promise<Record<string, unknown>> {
    if (!this.apiKey) throw new PlacesError('places_not_configured', 'Google Places is not configured for Local Concierge.');
    if (!fieldMask || fieldMask.includes('*') || /\s/.test(fieldMask)) {
      throw new PlacesError('places_query_invalid', 'The Places response field mask is not approved.');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('places timeout')), REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort(externalSignal?.reason);
    externalSignal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await this.fetchImpl(`${GOOGLE_PLACES_BASE_URL}/${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey,
          'x-goog-fieldmask': fieldMask,
          'x-goog-request-params': `cortex-concierge=${this.now()}`,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const raw = await response.text();
      if (Buffer.byteLength(raw, 'utf8') > 512 * 1024) throw new PlacesError('places_response_invalid', 'Places returned an oversized response.');
      let parsed: unknown;
      try { parsed = raw ? JSON.parse(raw) : {}; } catch { throw new PlacesError('places_response_invalid', 'Places returned an invalid response.'); }
      if (!response.ok) {
        const status = response.status;
        if (status === 401 || status === 403) throw new PlacesError('places_auth_failed', 'Places authentication was rejected.');
        if (status === 429) throw new PlacesError('places_quota_exhausted', 'Places quota is unavailable.');
        throw new PlacesError('places_unavailable', `Places discovery is unavailable (${status}).`);
      }
      return record(parsed);
    } catch (error) {
      if (error instanceof PlacesError) throw error;
      if (controller.signal.aborted) throw new PlacesError('places_timeout', 'Places discovery timed out.');
      throw new PlacesError('places_unavailable', 'Places discovery is unavailable.');
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener('abort', onAbort);
    }
  }

  private mapPlace(value: Record<string, unknown>, query: PlaceQuery): PlaceCandidate | null {
    const providerPlaceId = text(value.id);
    const displayName = text(record(value.displayName).text);
    if (!providerPlaceId || !displayName || providerPlaceId.length > 512 || displayName.length > 512) return null;
    const normalizedPhone = normalizePublicBusinessPhone(
      text(value.internationalPhoneNumber) || text(value.nationalPhoneNumber),
      query.area.countryCode,
    );
    const coordinates = validCoordinates(value.location);
    const rawStatus = text(value.businessStatus);
    const businessStatus = rawStatus === 'OPERATIONAL'
      ? 'operational'
      : rawStatus === 'CLOSED_TEMPORARILY' ? 'temporarily_closed'
        : rawStatus === 'CLOSED_PERMANENTLY' ? 'permanently_closed' : 'unknown';
    const openNow = record(value.currentOpeningHours).openNow;
    const rating = boundedNumber(value.rating, 0, 5);
    const ratingCount = boundedInteger(value.userRatingCount, 0, 10_000_000);
    const priceLevel = googlePriceLevel(value.priceLevel);
    const typeValues = array(value.types).filter((entry): entry is string => typeof entry === 'string' && entry.length <= 128);
    return {
      id: `google_places:${providerPlaceId}`,
      provider: 'google_places',
      providerPlaceId,
      displayName,
      formattedAddress: text(value.formattedAddress),
      coordinates,
      primaryType: text(value.primaryType),
      types: typeValues,
      businessStatus,
      openingConfidence: openNow === true ? 'open' : openNow === false ? 'closed' : 'unknown',
      websiteUrl: safeHttpUrl(value.websiteUri, normalizedPhone),
      mapsUrl: safeHttpUrl(value.googleMapsUri, normalizedPhone),
      rating,
      ratingCount,
      priceLevel,
      normalizedPhone,
      phoneDisplay: normalizedPhone ? text(value.nationalPhoneNumber) || text(value.internationalPhoneNumber) || normalizedPhone : null,
      phoneHash: normalizedPhone ? saltedPhoneHash(normalizedPhone, this.options.phoneHashSalt) : null,
      distanceMeters: coordinates ? haversineMeters(query.area.coordinates, coordinates) : null,
      rankScore: 0,
      rankReasons: [],
      attribution: GOOGLE_PLACES_ATTRIBUTION,
    };
  }
}

export function googlePlacesKeyFromEnvironment(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = env.CORTEX_GOOGLE_PLACES_API_KEY?.trim();
  return key && key.length <= 512 ? key : null;
}

export function deriveEphemeralPhoneHashSalt(seed = process.env.CORTEX_LOCAL_CONCIERGE_PHONE_HASH_SALT): string {
  if (seed && seed.length >= 24) return seed;
  // This fallback is process-local and intentionally prevents stable hashes
  // across restarts until the user configures a persistent secret. Search still
  // works, but cross-campaign suppression must not rely on this ephemeral salt.
  return crypto.randomBytes(32).toString('hex');
}

function deduplicateCandidates(candidates: readonly PlaceCandidate[]): PlaceCandidate[] {
  const unique = new Map<string, PlaceCandidate>();
  for (const candidate of candidates) {
    const key = candidate.phoneHash || candidate.id;
    const existing = unique.get(key);
    if (!existing || candidate.distanceMeters !== null && (existing.distanceMeters === null || candidate.distanceMeters < existing.distanceMeters)) {
      unique.set(key, candidate);
    }
  }
  return [...unique.values()];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized && normalized.length <= 2_000 ? normalized : null;
}

function boundedNumber(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function boundedInteger(value: unknown, min: number, max: number): number | null {
  const parsed = boundedNumber(value, min, max);
  return parsed !== null && Number.isInteger(parsed) ? parsed : null;
}

function googlePriceLevel(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4) return value;
  const levels: Record<string, number> = {
    PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2,
    PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4,
  };
  return typeof value === 'string' ? levels[value] ?? null : null;
}

function safeHttpUrl(value: unknown, protectedPhone: string | null = null): string | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
    return redactPhoneBearingPublicUrl(url.toString(), protectedPhone);
  } catch {
    return null;
  }
}
