/** Provider-neutral discovery types. Provider response objects must be mapped
 * here before they reach campaign state, UI, or an MCP response. */

export type LocalConciergeSearchCategory =
  | 'hotel'
  | 'restaurant'
  | 'vehicle_service'
  | 'gas_service'
  | 'generic_verification';

export interface SearchCoordinates {
  latitude: number;
  longitude: number;
}

export interface SearchArea {
  label: string;
  coordinates: SearchCoordinates;
  timezone: string;
  countryCode: string | null;
  source: 'explicit_area' | 'coordinates' | 'approved_current_location';
}

export interface PlaceQuery {
  category: LocalConciergeSearchCategory;
  area: SearchArea;
  radiusMeters: number;
  languageCode?: string;
  maxResults: number;
  /** The field is intentionally descriptive only. Map search never proves it. */
  requiredLabels?: readonly string[];
  maximumPriceLevel?: number | null;
}

/** `fixture` exists only for hermetic simulator/verifier data. It never makes
 * a network request and must not be presented as Google discovery data. */
/**
 * `direct_number` is deliberately not a Places provider. It uses the shared
 * candidate projection only so the exact same authority machinery can bind a
 * single user-staged number without leaking the number itself.
 */
export type LocalConciergePlacesProvider = 'google_places' | 'fixture' | 'direct_number';

export interface PlaceAttribution {
  provider: LocalConciergePlacesProvider;
  /** User-visible attribution required by the discovery provider. */
  text: string;
  termsUrl: string;
}

export interface PlaceCandidate {
  /** Stable provider+place identifier, never derived from name/address. */
  id: string;
  provider: LocalConciergePlacesProvider;
  providerPlaceId: string;
  displayName: string;
  formattedAddress: string | null;
  coordinates: SearchCoordinates | null;
  primaryType: string | null;
  types: string[];
  businessStatus: 'operational' | 'temporarily_closed' | 'permanently_closed' | 'unknown';
  openingConfidence: 'open' | 'closed' | 'unknown';
  websiteUrl: string | null;
  mapsUrl: string | null;
  rating: number | null;
  ratingCount: number | null;
  priceLevel: number | null;
  /** Full E.164 is protected state only. Never send this field to MCP/UI. */
  normalizedPhone: string | null;
  phoneDisplay: string | null;
  phoneHash: string | null;
  distanceMeters: number | null;
  rankScore: number;
  rankReasons: string[];
  attribution: PlaceAttribution;
}

export interface PlacesSearchResult {
  candidates: PlaceCandidate[];
  attribution: PlaceAttribution;
  exhaustedRadius: boolean;
}

export interface PlacesAdapter {
  resolveArea?(input: { label: string; languageCode?: string; countryCode?: string | null; signal?: AbortSignal }): Promise<SearchArea>;
  search(query: PlaceQuery, options?: { signal?: AbortSignal }): Promise<PlacesSearchResult>;
  details?(candidate: Pick<PlaceCandidate, 'providerPlaceId'>, options?: { signal?: AbortSignal }): Promise<Partial<PlaceCandidate>>;
}

export class PlacesError extends Error {
  constructor(
    public readonly code:
      | 'places_not_configured'
      | 'places_auth_failed'
      | 'places_quota_exhausted'
      | 'places_timeout'
      | 'places_unavailable'
      | 'places_response_invalid'
      | 'places_query_invalid',
    message: string,
  ) {
    super(message);
    this.name = 'PlacesError';
  }
}

export const GOOGLE_PLACES_ATTRIBUTION: PlaceAttribution = {
  provider: 'google_places',
  text: 'Search data from Google Maps Platform; availability is not verified by phone.',
  termsUrl: 'https://maps.google.com/help/terms_maps/',
};

/** Deliberately distinct attribution for no-network deterministic fixtures. */
export const FIXTURE_PLACES_ATTRIBUTION: PlaceAttribution = {
  provider: 'fixture',
  text: 'Deterministic Local Concierge fixture data; not a live business search.',
  termsUrl: 'https://example.invalid/local-concierge-fixture',
};

/** Neutral provenance shown for a user-supplied direct target. No recipient
 * label, raw number, or purpose belongs in this durable/public record. */
export const DIRECT_NUMBER_ATTRIBUTION: PlaceAttribution = {
  provider: 'direct_number',
  text: 'Direct number supplied by the user; no directory search was performed.',
  termsUrl: 'https://example.invalid/local-concierge-direct-number',
};
