import { commitTermsHash } from './authority';
import { isValidLocalConciergeInstant } from './schema';
import type {
  CampaignAttempt,
  CommitAuthority,
  LocalConciergeCampaign,
  SafeAttemptFact,
} from './types';

const PROHIBITED_FACT_PATTERN = /(?:\b(?:cvv|cvc|otp|one[ -]?time(?:[ -]?pass(?:word|code))?|password|passcode|pin|passport|national[ -]?id|social[ -]?security)\b|\b(?:\d[ -]*?){13,19}\b)/i;
const SAFE_FACT_KEYS = new Set<SafeAttemptFact['key']>([
  'availability', 'price_minor', 'currency', 'deposit_minor',
  'cancellation_deadline', 'confirmation_code', 'staff_name',
  'reservation_acknowledged', 'unknown_accepted',
]);

export class LocalConciergeEvidenceError extends Error {
  constructor(message: string, readonly code = 'local_concierge_evidence_invalid') {
    super(message);
    this.name = 'LocalConciergeEvidenceError';
  }
}

function evidenceError(message: string, code?: string): never {
  throw new LocalConciergeEvidenceError(message, code);
}

function cleanedText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string') evidenceError(`${label} must be text.`);
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > maximum || PROHIBITED_FACT_PATTERN.test(clean)) {
    evidenceError(`${label} contains unsupported sensitive data.`);
  }
  return clean;
}

/**
 * Normalizes the only evidence facts that can enter durable campaign state.
 * Callers do not get a generic key/value escape hatch: a future extractor must
 * map untrusted speech into this small fact vocabulary or discard it.
 */
export function sanitizeAttemptFacts(value: unknown): SafeAttemptFact[] {
  if (!Array.isArray(value) || value.length > 32) evidenceError('Attempt facts are invalid.');
  const seen = new Set<string>();
  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) evidenceError('Attempt fact is invalid.');
    const fact = entry as Record<string, unknown>;
    if (Object.keys(fact).some((key) => key !== 'key' && key !== 'value') || typeof fact.key !== 'string' || !SAFE_FACT_KEYS.has(fact.key as SafeAttemptFact['key'])) {
      evidenceError('Attempt fact is invalid.');
    }
    if (seen.has(fact.key)) evidenceError('Attempt facts contain duplicate keys.');
    seen.add(fact.key);
    let normalized: string | number | boolean;
    switch (fact.key) {
      case 'availability':
      case 'reservation_acknowledged':
      case 'unknown_accepted':
        if (typeof fact.value !== 'boolean') evidenceError(`Attempt fact ${fact.key} is invalid.`);
        normalized = fact.value;
        break;
      case 'price_minor':
      case 'deposit_minor':
        if (typeof fact.value !== 'number' || !Number.isSafeInteger(fact.value) || fact.value < 0 || fact.value > 9_999_999_999) {
          evidenceError(`Attempt fact ${fact.key} is invalid.`);
        }
        normalized = fact.value;
        break;
      case 'currency':
        if (typeof fact.value !== 'string' || !/^[A-Za-z]{3}$/.test(fact.value)) evidenceError('Attempt fact currency is invalid.');
        normalized = fact.value.toUpperCase();
        break;
      case 'cancellation_deadline':
        if (!isValidLocalConciergeInstant(fact.value)) evidenceError('Attempt fact cancellation deadline is invalid.');
        normalized = fact.value;
        break;
      case 'confirmation_code':
        normalized = cleanedText(fact.value, 'confirmation code', 128);
        break;
      case 'staff_name':
        normalized = cleanedText(fact.value, 'staff name', 120);
        break;
      default:
        // Keeps the switch exhaustiveness assertion valid if types evolve.
        evidenceError(`Attempt fact ${String(fact.key)} is unsupported.`);
    }
    return { key: fact.key as SafeAttemptFact['key'], value: normalized };
  });
}

export function sanitizeAttemptSummary(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return cleanedText(value, 'Attempt summary', 800);
}

export function factValue<T extends SafeAttemptFact['value']>(
  facts: readonly SafeAttemptFact[],
  key: SafeAttemptFact['key'],
): T | null {
  const fact = facts.find((entry) => entry.key === key);
  return (fact?.value as T | undefined) ?? null;
}

export interface ConfirmationEvaluation {
  confirmed: boolean;
  disposition: 'confirmed' | 'available_needs_commit' | 'inconclusive';
  termsHash: string;
  blockers: string[];
}

/**
 * Checks structured facts rather than trusting a spoken/model assertion. It
 * does not consume an authority: coordinator code must atomically validate and
 * consume the exact commit authority before publishing `confirmed`.
 */
export function evaluateConfirmationEvidence(input: {
  campaign: LocalConciergeCampaign;
  attempt: Pick<CampaignAttempt, 'candidateId' | 'facts'>;
  commitAuthority: CommitAuthority | null;
}): ConfirmationEvaluation {
  const { campaign, attempt, commitAuthority } = input;
  const facts = sanitizeAttemptFacts(attempt.facts);
  const availability = factValue<boolean>(facts, 'availability');
  const acknowledged = factValue<boolean>(facts, 'reservation_acknowledged');
  const confirmationCode = factValue<string>(facts, 'confirmation_code');
  const staffName = factValue<string>(facts, 'staff_name');
  const price = factValue<number>(facts, 'price_minor');
  const deposit = factValue<number>(facts, 'deposit_minor');
  const currency = factValue<string>(facts, 'currency');
  const cancellationDeadline = factValue<string>(facts, 'cancellation_deadline');
  const unknownAccepted = factValue<boolean>(facts, 'unknown_accepted');
  const terms = {
    total: price === null || currency === null ? null : { amountMinor: price, currency },
    deposit: deposit === null || currency === null ? null : { amountMinor: deposit, currency },
    cancellationDeadline,
    service: `${campaign.spec.category}:${campaign.spec.template.kind}`,
  };
  const termsHash = commitTermsHash(terms);
  const blockers: string[] = [];
  if (availability !== true) blockers.push('availability_not_confirmed');
  if (campaign.spec.intent !== 'reservation') {
    return {
      confirmed: availability === true,
      disposition: availability === true ? 'confirmed' : 'inconclusive',
      termsHash,
      blockers,
    };
  }
  if (!commitAuthority || commitAuthority.status !== 'active') blockers.push('commit_authority_missing');
  else {
    if (commitAuthority.candidateId !== attempt.candidateId) blockers.push('candidate_changed');
    if (commitAuthority.termsHash !== termsHash) blockers.push('terms_hash_changed');
    if (commitAuthority.allowedTotal && (price === null || currency !== commitAuthority.allowedTotal.currency || price > commitAuthority.allowedTotal.amountMinor)) blockers.push('total_outside_authority');
    if (commitAuthority.allowedDeposit && (deposit === null || currency !== commitAuthority.allowedDeposit.currency || deposit > commitAuthority.allowedDeposit.amountMinor)) blockers.push('deposit_outside_authority');
    if (commitAuthority.cancellationDeadline && cancellationDeadline !== commitAuthority.cancellationDeadline) blockers.push('cancellation_changed');
  }
  if (!acknowledged) blockers.push('reservation_not_acknowledged');
  if (!confirmationCode && !staffName) blockers.push('confirmation_evidence_missing');
  const materialUnknown = price === null || deposit === null || cancellationDeadline === null;
  if (materialUnknown && unknownAccepted !== true) blockers.push('material_terms_unknown');
  const confirmed = blockers.length === 0;
  return {
    confirmed,
    disposition: confirmed ? 'confirmed' : availability === true ? 'available_needs_commit' : 'inconclusive',
    termsHash,
    blockers,
  };
}
