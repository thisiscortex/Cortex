import type { PlaceCandidate, PlaceQuery } from './types';

const NEUTRAL_RATING = 3.7;
const RATING_PRIOR_WEIGHT = 25;

export function rankPlaceCandidates(
  query: PlaceQuery,
  candidates: readonly PlaceCandidate[],
): PlaceCandidate[] {
  return candidates
    .map((candidate) => rankCandidate(query, candidate))
    .sort((left, right) => (
      right.rankScore - left.rankScore
      || (left.distanceMeters ?? Number.MAX_SAFE_INTEGER) - (right.distanceMeters ?? Number.MAX_SAFE_INTEGER)
      || left.id.localeCompare(right.id)
    ));
}

function rankCandidate(query: PlaceQuery, candidate: PlaceCandidate): PlaceCandidate {
  let score = 0;
  const reasons: string[] = [];
  if (candidate.primaryType && categoryMatches(query.category, candidate.primaryType, candidate.types)) {
    score += 35;
    reasons.push('matching_category');
  }
  if (candidate.businessStatus === 'operational') {
    score += 20;
    reasons.push('operational');
  }
  if (candidate.openingConfidence === 'open') {
    score += 18;
    reasons.push('open_now');
  } else if (candidate.openingConfidence === 'closed') {
    score -= 40;
    reasons.push('reported_closed');
  }
  if (candidate.normalizedPhone) {
    score += 24;
    reasons.push('callable_public_number');
  }
  if (candidate.distanceMeters !== null) {
    const proximity = Math.max(0, 20 * (1 - candidate.distanceMeters / Math.max(query.radiusMeters, 1)));
    score += proximity;
    if (candidate.distanceMeters <= query.radiusMeters) reasons.push('within_radius');
  }
  const count = Math.max(0, candidate.ratingCount || 0);
  if (candidate.rating !== null) {
    const bayesianRating = ((candidate.rating * count) + (NEUTRAL_RATING * RATING_PRIOR_WEIGHT)) / (count + RATING_PRIOR_WEIGHT);
    score += Math.max(0, (bayesianRating - 2.5) * 6);
    if (count >= 10) reasons.push('review_confidence');
  }
  if (query.maximumPriceLevel !== null && query.maximumPriceLevel !== undefined && candidate.priceLevel !== null) {
    if (candidate.priceLevel <= query.maximumPriceLevel) {
      score += 8;
      reasons.push('map_price_compatible');
    } else {
      score -= 12;
      reasons.push('map_price_above_preference');
    }
  }
  return {
    ...candidate,
    rankScore: Math.round(score * 100) / 100,
    rankReasons: reasons,
  };
}

function categoryMatches(category: PlaceQuery['category'], primaryType: string, types: readonly string[]): boolean {
  const values = new Set([primaryType, ...types]);
  const expected: Record<PlaceQuery['category'], readonly string[]> = {
    hotel: ['hotel', 'lodging'],
    restaurant: ['restaurant', 'cafe', 'meal_takeaway'],
    vehicle_service: ['car_repair', 'car_wash', 'gas_station'],
    gas_service: ['gas_station'],
    generic_verification: [],
  };
  return expected[category].length === 0 || expected[category].some((type) => values.has(type));
}
