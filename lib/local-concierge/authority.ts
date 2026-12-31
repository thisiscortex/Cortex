import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  CallAuthority,
  CampaignOwner,
  CommitAuthority,
  LocalConciergeCampaign,
  PendingCallAuthority,
  PendingCommitDecision,
  RendererCallApprovalEvidence,
  UserIntentEvidence,
} from './types';
import { campaignTermsHash, isValidLocalConciergeInstant } from './schema';

const SHA256_HEX = /^[0-9a-f]{64}$/;
const AUTHORITY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_AUTHORITY_LIFETIME_MS = 24 * 60 * 60_000;

// JavaScript's `\b` is ASCII-oriented. Phrase matching for non-ASCII
// languages uses explicit Unicode letter, mark, and number boundaries instead.
// Every expression below is non-global so it is safe to reuse across requests.
const ENGLISH_CALL = /\b(?:call|phone|ring)\b/i;
const ENGLISH_CONTACT_INTENT = /\b(?:find|contact|ask|check|verify)\b/i;
const ENGLISH_CALL_ACTION = /\b(?:approve|authorize|allow|confirm)\b/i;
const ENGLISH_AFFIRMATIVE_DECISION = /\b(?:approve|confirm|accept)\b/i;
const ENGLISH_DECLINE_DECISION = /\b(?:decline|cancel|reject)\b/i;
const ENGLISH_EXPLICIT_NEGATION = /\b(?:no|not|never|do\s+not|don['’]?t|cannot|can['’]?t|won['’]?t|without)\b/i;
const ENGLISH_CALL_NEGATION = /\b(?:(?:do\s+not|don['’]?t|never|cannot|can['’]?t|won['’]?t)\s+(?:(?:approve|authorize|allow|confirm)\s+)?(?:this\s+)?(?:call|phone|ring)|without\s+(?:calling|phoning|ringing))\b/i;
const ENGLISH_BROAD_ACTION = /\b(?:approve|authorize|allow|confirm|accept)\s+(?:all|any|every)\b/i;
const ENGLISH_BROAD_TARGET = /\b(?:all|any|every)\s+(?:candidate(?:s)?|call(?:s)?|business(?:es)?|booking(?:s)?|decision(?:s)?)\b/i;
const DIRECT_E164 = /(?<!\d)\+[1-9]\d{7,14}(?!\d)/g;
const DIRECT_PURPOSE_MARKER = /(?:^|[^\p{L}\p{M}\p{N}_])(?:confirm|verify|check|ask(?:\s+whether)?|tell)(?=$|[^\p{L}\p{M}\p{N}_])/iu;
const DIRECT_CONTACT_NAME = /(?:^|[^\p{L}\p{M}\p{N}_])(?:call|phone)\s+([\p{L}\p{M}][\p{L}\p{M}\p{N} .'-]{0,63}?)\s+(?:(?:at|on)\s+)?(?:phone\s*(?:number)?|number)?\s*$/iu;
const DIRECT_PURPOSE_LEADING = /^(?:[\s,.;:!?-]*(?:confirm|verify|check|ask(?:\s+whether)?|tell)\s*)/iu;
// This is context extraction, not a second consent parser. It preserves one
// bounded phrase before the purpose marker, so a valid request such as
// "call ... in en and ask ..." cannot lose the user's spoken-language choice
// while the host reduces it to a purpose. Only a known canonical BCP-47 tag is
// authoritative. A natural-language phrase remains neutral data, which keeps
// places, dates, voice styles, and arbitrary prose from becoming an override.
const DIRECT_SPEECH_LANGUAGE_WORDING_TAIL = /(?:^|[^\p{L}\p{M}\p{N}_])((?:(?:speak(?:ing)?\s+(?:in\s+)?)|(?:(?:language|lang)\s*(?::\s*|=\s*|in\s+))|(?:in\s+))([\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’-]*(?:\s+[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’-]*){0,5}?))\s*$/iu;
const DIRECT_SPEECH_LANGUAGE_TRAILING_CONNECTOR = /[\s,.;:!?-]+(?:(?:and|then|et|puis|und|dann|y|luego|después)(?:[\s,.;:!?-]+(?:and|then|et|puis|und|dann|y|luego|después))*)[\s,.;:!?-]*$/iu;
const DIRECT_SPEECH_LANGUAGE_TRAILING_PUNCTUATION = /[\s,.;:!?-]+$/u;
const DIRECT_BCP47_CANDIDATE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,7}$/;
const DIRECT_REQUESTED_SPEAKING_LANGUAGE_PREFIX = 'Requested speaking language (BCP-47): ';
const DIRECT_LANGUAGE_NOTE_PREFIX = 'User-mentioned call-language text (verbatim): ';
const DIRECT_PRIVATE_CONTROL = /[\p{Cc}\p{Cf}]/u;

/**
 * A deliberately small, deterministic grammar for typed direct-number calls.
 * These profiles select only whether the host may derive a private automatic
 * intent from the actual user turn. They never parse model output, choose a
 * target beyond the one E.164 literal, or grant a general call authority.
 */
interface DirectCallLanguageProfile {
  readonly languageTag: string | null;
  readonly positiveCall: RegExp;
  readonly purposeMarker: RegExp;
  readonly purposeLeading: RegExp;
  readonly negation: RegExp;
  readonly decline: RegExp;
  readonly broadScope: RegExp;
}

const DIRECT_CALL_LANGUAGE_PROFILES: readonly DirectCallLanguageProfile[] = Object.freeze([
  Object.freeze({
    // Require the imperative and target up front, including mixed "Call … và hỏi".
    languageTag: 'vi',
    positiveCall: /^\s*(?:call|gọi)\s+\+[1-9]\d{7,14}\s+và\s+hỏi\s+\p{L}/iu,
    purposeMarker: /(?:^|\s)và\s+hỏi\s+/iu,
    purposeLeading: /^\s*và\s+hỏi\s+/iu,
    negation: /(?:^|[^\p{L}\p{M}])(?:đừng|không|chưa|chớ|khoan)(?![\p{L}\p{M}])/iu,
    decline: /(?:^|[^\p{L}\p{M}])(?:hủy|huỷ|thôi|dừng|từ\s+chối)(?![\p{L}\p{M}])/iu,
    broadScope: /(?:^|\s)(?:tất\s+cả|mọi\s+số|bất\s+kỳ|gọi\s+thêm)(?![\p{L}\p{M}])/iu,
  }),
  Object.freeze({
    // Preserve the established English parser output. An explicit BCP-47 tag or
    // language wording remains the speech-language selection for these lanes.
    languageTag: null,
    positiveCall: ENGLISH_CALL,
    purposeMarker: DIRECT_PURPOSE_MARKER,
    purposeLeading: DIRECT_PURPOSE_LEADING,
    negation: ENGLISH_CALL_NEGATION,
    decline: ENGLISH_DECLINE_DECISION,
    broadScope: /\b(?:(?:call|phone|ring)\s+(?:all|any|every)|(?:all|any|every)\s+(?:calls?|phones?|numbers?|candidates?|businesses?))\b/i,
  }),
  Object.freeze({
    languageTag: 'fr',
    positiveCall: /\b(?:appel(?:le|ez|er|ons|ent)|téléphon(?:e|ez|er|ons|ent)|contact(?:e|ez|er|ons|ent))\b/iu,
    purposeMarker: /\b(?:demand(?:ez|er|ons|ent|e)|vérifi(?:ez|er|ons|ent|e)|confirm(?:ez|er|ons|ent|e)|renseign(?:ez|er|ons|ent|e))\b/iu,
    purposeLeading: /^(?:[\s,.;:!?-]*(?:pour|et|puis|alors|afin\s+de)?\s*(?:demand(?:ez|er|ons|ent|e)|vérifi(?:ez|er|ons|ent|e)|confirm(?:ez|er|ons|ent|e)|renseign(?:ez|er|ons|ent|e))\s*)/iu,
    negation: /\b(?:(?:n['’]?(?:appel(?:le|ez|er|ons|ent)|téléphon(?:e|ez|er|ons|ent)|contact(?:e|ez|er|ons|ent)))|(?:(?:appel(?:le|ez|er|ons|ent)|téléphon(?:e|ez|er|ons|ent)|contact(?:e|ez|er|ons|ent))\s+(?:pas|jamais))|(?:sans\s+(?:appel(?:le|ez|er|ons|ent)|téléphon(?:e|ez|er|ons|ent)|contact(?:e|ez|er|ons|ent))))\b/iu,
    decline: /\b(?:refus(?:e|ez|er|ons|ent)|annul(?:e|ez|er|ons|ent)|rejet(?:te|ez|er|ons|tent))\b/iu,
    broadScope: /\b(?:(?:appel(?:le|ez|er|ons|ent)|téléphon(?:e|ez|er|ons|ent)|contact(?:e|ez|er|ons|ent))\s+(?:tous|toutes|chaque|n['’]importe\s+quel(?:le)?s?)|(?:tous|toutes|chaque|n['’]importe\s+quel(?:le)?s?)\s+(?:appels?|numéros?|candidat(?:e)?s?|entreprises?))\b/iu,
  }),
  Object.freeze({
    languageTag: 'de',
    positiveCall: /\b(?:ruf(?:e|en|t)?|anruf(?:e|en|t)?|telefonier(?:e|en|t)?)\b/iu,
    purposeMarker: /\b(?:frag(?:en|e|t)?|bestätig(?:en|e|t)?|prüf(?:en|e|t)?|klär(?:en|e|t)?)\b/iu,
    purposeLeading: /^(?:[\s,.;:!?-]*(?:um|und|dann|bitte)?\s*(?:frag(?:en|e|t)?|bestätig(?:en|e|t)?|prüf(?:en|e|t)?|klär(?:en|e|t)?)(?:\s+Sie)?\s*)/iu,
    negation: /\b(?:(?:ruf(?:e|en|t)?|anruf(?:e|en|t)?|telefonier(?:e|en|t)?)(?:\s+Sie)?\s+(?:nicht|nie|niemals)|(?:nicht|nie|niemals)\s+(?:ruf(?:e|en|t)?|anruf(?:e|en|t)?|telefonier(?:e|en|t)?)|(?:ohne\s+(?:ruf(?:e|en|t)?|anruf(?:e|en|t)?|telefonier(?:e|en|t)?)))\b/iu,
    decline: /\b(?:lehn(?:e|en|t)\s+ab|ablehn(?:e|en|t)?|stornier(?:e|en|t)?|abbrech(?:e|en|t)?)\b/iu,
    broadScope: /\b(?:(?:ruf(?:e|en|t)?|anruf(?:e|en|t)?|telefonier(?:e|en|t)?)(?:\s+Sie)?\s+(?:alle|allen|jeden|jede|jedes|beliebig(?:e|en|er|es)?)|(?:alle|allen|jeden|jede|jedes|beliebig(?:e|en|er|es)?)\s+(?:anrufe?|telefonate?|nummern|kandidaten|unternehmen))\b/iu,
  }),
  Object.freeze({
    languageTag: 'es',
    positiveCall: /\b(?:llam(?:a|as|e|es|ad|en|ar)|telefon(?:a|as|e|es|ad|en|ar)|contact(?:a|as|e|es|ad|en|ar))\b/iu,
    purposeMarker: /\b(?:pregunt(?:ad|en|ar|a|e)|confirm(?:ad|en|ar|a|e)|verific(?:ad|en|ar|a|e)|comprueb(?:ad|en|ar|a|e))\b/iu,
    purposeLeading: /^(?:[\s,.;:!?-]*(?:para|y|luego|después)?\s*(?:pregunt(?:ad|en|ar|a|e)|confirm(?:ad|en|ar|a|e)|verific(?:ad|en|ar|a|e)|comprueb(?:ad|en|ar|a|e))\s*)/iu,
    negation: /\b(?:(?:no|nunca|jamás)\s+(?:llam(?:a|as|e|es|ad|en|ar)|telefon(?:a|as|e|es|ad|en|ar)|contact(?:a|as|e|es|ad|en|ar))|(?:llam(?:a|as|e|es|ad|en|ar)|telefon(?:a|as|e|es|ad|en|ar)|contact(?:a|as|e|es|ad|en|ar))\s+(?:no|nunca|jamás)|(?:sin\s+(?:llam(?:a|as|e|es|ad|en|ar)|telefon(?:a|as|e|es|ad|en|ar)|contact(?:a|as|e|es|ad|en|ar))))\b/iu,
    decline: /\b(?:rechaz(?:a|e|ad|an|ar)|cancel(?:a|e|ad|en|ar)|anul(?:a|e|ad|an|ar))\b/iu,
    broadScope: /\b(?:(?:llam(?:a|as|e|es|ad|en|ar)|telefon(?:a|as|e|es|ad|en|ar)|contact(?:a|as|e|es|ad|en|ar))(?:\s+a(?:\s+los?)?)?\s+(?:todos|todas|cada|cualquier(?:es)?)|(?:todos|todas|cada|cualquier(?:es)?)\s+(?:llamadas?|números?|candidatos?|empresas?))\b/iu,
  }),
]);

export class LocalConciergeAuthorityError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'LocalConciergeAuthorityError';
  }
}

function authorityError(message: string, code: string): never {
  throw new LocalConciergeAuthorityError(message, code);
}

function constantTimeText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function iso(now: number): string { return new Date(now).toISOString(); }

function requireOwner(owner: CampaignOwner): CampaignOwner {
  if (!owner || typeof owner.sessionId !== 'string' || !owner.sessionId || owner.sessionId.length > 512
    || typeof owner.provider !== 'string') authorityError('The campaign owner is invalid.', 'local_concierge_authority_invalid');
  return owner;
}

function requireDigest(value: string, label: string): string {
  if (!SHA256_HEX.test(value)) authorityError(`${label} is invalid.`, 'local_concierge_authority_invalid');
  return value;
}

function validAuthorityId(value: string): string {
  if (!AUTHORITY_ID.test(value)) authorityError('The authority identifier is invalid.', 'local_concierge_authority_invalid');
  return value;
}

function requireExpiry(expiresAt: string, now: number): number {
  const parsed = Date.parse(expiresAt);
  if (!isValidLocalConciergeInstant(expiresAt) || parsed <= now || parsed - now > MAX_AUTHORITY_LIFETIME_MS) {
    authorityError('The authority expiry is invalid.', 'local_concierge_authority_invalid');
  }
  return parsed;
}

function exactOwner(left: CampaignOwner, right: CampaignOwner): boolean {
  return left.provider === right.provider && constantTimeText(left.sessionId, right.sessionId);
}

function containsExplicitNegation(message: string): boolean {
  return ENGLISH_EXPLICIT_NEGATION.test(message);
}

function containsDeclineLanguage(message: string): boolean {
  return ENGLISH_DECLINE_DECISION.test(message);
}

function containsCallNegation(message: string): boolean {
  return ENGLISH_CALL_NEGATION.test(message);
}

interface DirectSpeechLanguageHint {
  /** A canonical, known BCP-47 tag. This is the only authoritative value. */
  requestedTag: string | null;
  /** Exact bounded wording supplied by the user; it is neutral host data. */
  wording: string;
  /** Span of `wording` inside the normalized pre-purpose source. */
  start: number;
  end: number;
}

function knownCanonicalLanguageTag(value: string): string | null {
  if (!DIRECT_BCP47_CANDIDATE.test(value)) return null;
  try {
    const canonical = Intl.getCanonicalLocales(value)[0] || '';
    const primary = new Intl.Locale(canonical).language;
    if (!canonical || primary === 'und') return null;
    // Intl accepts structurally valid private/reserved primary subtags. Use
    // the standard display-name table as a small runtime-known-language gate
    // instead of turning arbitrary strings such as `zz` into an override.
    const displayName = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(primary);
    return displayName ? canonical : null;
  } catch {
    return null;
  }
}

function directSpeechLanguageHint(message: string): DirectSpeechLanguageHint | null {
  const normalized = message.normalize('NFC').trim();
  const beforeConnector = normalized
    .replace(DIRECT_SPEECH_LANGUAGE_TRAILING_CONNECTOR, '')
    .replace(DIRECT_SPEECH_LANGUAGE_TRAILING_PUNCTUATION, '')
    .trim();
  const match = DIRECT_SPEECH_LANGUAGE_WORDING_TAIL.exec(beforeConnector);
  if (!match) return null;
  const wording = match[1]!.trim().replace(/\s+/g, ' ');
  const value = match[2]!.trim().replace(/\s+/g, ' ');
  if (!wording || Array.from(wording).length > 80 || DIRECT_PRIVATE_CONTROL.test(wording)) return null;
  const startInMatch = match[0].lastIndexOf(match[1]!);
  const start = match.index + Math.max(0, startInMatch);
  return Object.freeze({
    requestedTag: knownCanonicalLanguageTag(value),
    wording,
    start,
    end: start + match[1]!.length,
  });
}

function directPurposeWithLanguageHint(directPurpose: string, language: DirectSpeechLanguageHint | null): string | null {
  if (!language) return directPurpose;
  const prefix = language.requestedTag
    ? `${DIRECT_REQUESTED_SPEAKING_LANGUAGE_PREFIX}${language.requestedTag}. `
    : `${DIRECT_LANGUAGE_NOTE_PREFIX}${JSON.stringify(language.wording)}. `;
  const combined = `${prefix}${directPurpose}`;
  // The host must not silently discard a requested language just to make a
  // brief fit. The surrounding direct-intent parser fails closed instead.
  return Array.from(combined).length <= 280 ? combined : null;
}

function directContactPrefixWithoutLanguageHint(
  before: string,
  sourceWithoutPhone: string,
  language: DirectSpeechLanguageHint | null,
): string {
  if (!language || language.start >= before.length || language.end > before.length
    || sourceWithoutPhone.slice(language.start, language.end) !== language.wording) {
    return before;
  }
  return `${before.slice(0, language.start)} ${before.slice(language.end)}`.trim().replace(/\s+/g, ' ');
}

/**
 * Apply the same bounded language-context projection to a renderer-staged
 * direct purpose as to a host-parsed direct turn. This is not call authority:
 * it only preserves a clear speaking-language request for the isolated speech
 * policy after the ordinary direct-form review/approval flow has succeeded.
 */
export function directCallBriefWithSpeechLanguageContext(purpose: string): string | null {
  if (typeof purpose !== 'string' || !purpose || DIRECT_PRIVATE_CONTROL.test(purpose)) return null;
  // A host-parsed direct intent may already carry one of these bounded labels.
  // Preserve it verbatim rather than scanning its embedded purpose a second
  // time and creating conflicting language notes.
  if (purpose.startsWith(DIRECT_REQUESTED_SPEAKING_LANGUAGE_PREFIX)
    || purpose.startsWith(DIRECT_LANGUAGE_NOTE_PREFIX)) {
    return purpose;
  }
  const normalized = purpose.normalize('NFC');
  const marker = DIRECT_PURPOSE_MARKER.exec(normalized);
  const beforePurpose = marker && marker.index !== undefined
    ? normalized.slice(0, marker.index)
    : '';
  const language = directSpeechLanguageHint(beforePurpose) || directSpeechLanguageHint(normalized);
  return directPurposeWithLanguageHint(purpose, language);
}

/** A single normalized representation used for pending decisions and commits. */
export function commitTermsHash(input: {
  total: CommitAuthority['allowedTotal'];
  deposit: CommitAuthority['allowedDeposit'];
  cancellationDeadline: string | null;
  service: string;
}): string {
  return campaignTermsHash({
    total: input.total,
    deposit: input.deposit,
    cancellationDeadline: input.cancellationDeadline,
    service: input.service,
  });
}

export function digestUserMessage(message: string): string {
  return createHash('sha256').update(message, 'utf8').digest('hex');
}

/**
 * An exact proposal/decision identifier prevents an old card from being
 * applied to a different campaign. It does not make a blanket approval safe.
 * Keep this deliberately conservative: a user can always use the short,
 * singular exact approval wording shown with the card instead of asking the
 * host to infer which of several targets or commitments a broad phrase meant.
 */
function containsBroadAuthorityLanguage(message: string): boolean {
  return ENGLISH_BROAD_ACTION.test(message)
    || ENGLISH_BROAD_TARGET.test(message);
}

function directCallLanguageProfileForMessage(message: string): DirectCallLanguageProfile | null {
  return DIRECT_CALL_LANGUAGE_PROFILES.find((profile) => (
    profile.positiveCall.test(message) && profile.purposeMarker.test(message)
  )) ?? null;
}

function directCallSafetyBlocked(message: string): boolean {
  if (containsCallNegation(message) || containsDeclineLanguage(message) || containsBroadAuthorityLanguage(message)) {
    return true;
  }
  return DIRECT_CALL_LANGUAGE_PROFILES.some((profile) => (
    profile.negation.test(message)
    || profile.decline.test(message)
    || profile.broadScope.test(message)
  ));
}

function directPurposeWithLanguageTag(directPurpose: string, languageTag: string | null): string | null {
  if (!languageTag) return directPurpose;
  const combined = `${DIRECT_REQUESTED_SPEAKING_LANGUAGE_PREFIX}${languageTag}. ${directPurpose}`;
  return Array.from(combined).length <= 280 ? combined : null;
}

/** Narrow classification made only from an actual user turn at the host. */
export function hasExplicitLocalConciergeCallConsent(message: string): boolean {
  // A sentence that contains both a positive verb and a denial (for example,
  // "do not approve this call") is not authority. Reject rather than trying
  // to infer grammatical scope from untrusted natural language.
  if (directCallIntentFromUserMessage(message) || contactCallIntentFromUserMessage(message)) return true;
  if (containsCallNegation(message) || containsDeclineLanguage(message)) return false;
  const call = ENGLISH_CALL.test(message);
  const intent = ENGLISH_CONTACT_INTENT.test(message);
  // Keep the long-standing English evidence classification separate from the
  // narrower direct-number parser. A broad English turn may still
  // be valid evidence for a later proposal rejection; it must not become a
  // one-message direct dial. Newly added language profiles, on the other hand,
  // are direct-only and must pass their own scoped safety checks here.
  return (call && intent)
    || (!directCallSafetyBlocked(message) && directCallLanguageProfileForMessage(message) !== null);
}

export interface LocalConciergeDirectCallIntent {
  phoneNumber: string;
  /** Bounded call brief with the raw number removed. */
  purpose: string;
}

// Naming Call Assistant is what authorises a direct call. Without it nothing
// dials; with it the user does not have to follow any sentence pattern.
const CALL_ASSISTANT_NAME = /(?:(?<![\p{L}\p{M}])(dùng|sử\s+dụng|xài|bằng|qua|use|using|with|via|avec)\s+)?(?:call[\s-]*as{1,2}is{0,2}tant|trợ\s+lý\s+(?:gọi(?:\s+điện)?|nghe\s+máy)|assistant\s+d['’]appel)(?:\s+(?:to|để)(?![\p{L}\p{M}]))?(?:\s*[:,])?/giu;
const CALL_ASSISTANT_VERB = /(?<![\p{L}\p{M}])(?:gọi|call|phone|dial|ring|appel\p{L}*|llam\p{L}*|ruf\p{L}*)(?![\p{L}\p{M}])/iu;
const CALL_ASSISTANT_REFUSAL = /(?<![\p{L}\p{M}])(?:(?:đừng|chớ|khoan|không\s+cần|không\s+được|chưa\s+cần|thôi\s+khỏi)(?:\s+có)?\s+(?:dùng|gọi|call)|(?:don['’]?t|do\s+not|never)\s+(?:use|call|dial|phone|ring))(?![\p{L}\p{M}])/iu;
const CALL_ASSISTANT_QUESTION = /(?<![\p{L}\p{M}])(?:làm\s+sao|làm\s+thế\s+nào|tại\s+sao|vì\s+sao|ví\s+dụ|how\s+(?:do|to|can)|why|for\s+example)(?![\p{L}\p{M}])/iu;
// E.164 with the separators people actually type, or a Vietnamese local number.
const CALL_ASSISTANT_NUMBER = /(?<![\p{L}\p{N}+])(?:\+[1-9](?:[ .()-]{0,2}\d){7,14}|0\d(?:[ .-]?\d){8})(?![ .-]?\d)/gu;
const VIETNAMESE_TEXT = /[ăâđêôơư]|[\u1ea0-\u1ef9]|(?<![\p{L}\p{M}])gọi(?![\p{L}\p{M}])/iu;
export const CALL_ASSISTANT_COMMAND_PREFIX = 'User-authored call command (verbatim, number removed): ';

/**
 * Extract the one exact direct-number target from the actual user message.
 * This runs only in the host session route/capability registry. The model sees
 * a no-argument tool and therefore cannot substitute another number or brief.
 */
export function directCallIntentFromUserMessage(message: string): LocalConciergeDirectCallIntent | null {
  const raw = typeof message === 'string' ? message.trim().normalize('NFC') : '';
  if (!raw || raw.length > 32_000) return null;
  const flat = raw.replace(/[\t\n\r]+/g, ' ');
  if (DIRECT_PRIVATE_CONTROL.test(flat)) return null;
  const names = [...flat.matchAll(CALL_ASSISTANT_NAME)];
  if (!names.length) return null;
  let text = flat.replace(CALL_ASSISTANT_NAME, ' ').replace(/\s+/g, ' ').trim().replace(/^[,.;:!-]+\s*/, '');
  if (!names.some((name) => name[1]) && !CALL_ASSISTANT_VERB.test(text)) return null;
  if (CALL_ASSISTANT_REFUSAL.test(flat) || CALL_ASSISTANT_REFUSAL.test(text)
    || containsCallNegation(text)
    || DIRECT_CALL_LANGUAGE_PROFILES.some((profile) => profile.languageTag && profile.languageTag !== 'vi'
      && profile.negation.test(text))) return null;
  // Two numbers, even the same one twice, is not one unambiguous target.
  const numbers = [...text.matchAll(CALL_ASSISTANT_NUMBER)];
  if (numbers.length !== 1) return null;
  const typed = numbers[0]![0];
  if (CALL_ASSISTANT_QUESTION.test(text.slice(0, numbers[0]!.index))) return null;
  if (typed.startsWith('0') && !VIETNAMESE_TEXT.test(flat)) return null;
  const digits = typed.replace(/\D/g, '');
  const phoneNumber = typed.startsWith('0') ? `+84${digits.slice(1)}` : `+${digits}`;
  if (!/^\+[1-9]\d{7,14}$/.test(phoneNumber)) return null;
  text = text.replace(typed, phoneNumber);
  return grammarDirectCallIntent(text) ?? looseDirectCallIntent(text, phoneNumber);
}

const CONTACT_CALL_TARGET = /(?<![\p{L}\p{M}])(?:gọi(?:\s+điện(?:\s+thoại)?)?(?:\s+cho)?|call|phone|dial|ring)\s+(.+)$/iu;
const CONTACT_CALL_STOP = /[,.;:!?]|\s(?:để|hỏi|nói|báo|nhắc|xem|về|giúp|dùm|giùm|nhé|nha|and|to|about|that|ask|tell|for|please)(?![\p{L}\p{M}])/iu;

/**
 * A call by name instead of by number. Same gate as a numbered call; the host
 * turns the name into a number from Contacts, never the model.
 */
export function contactCallIntentFromUserMessage(
  message: string,
): { contactQuery: string; purpose: string } | null {
  const raw = typeof message === 'string' ? message.trim().normalize('NFC') : '';
  if (!raw || raw.length > 32_000 || /\d{5}/.test(raw.replace(/[\s().-]/g, ''))) return null;
  const flat = raw.replace(/[\t\n\r]+/g, ' ');
  if (DIRECT_PRIVATE_CONTROL.test(flat) || !flat.match(CALL_ASSISTANT_NAME)) return null;
  const text = flat.replace(CALL_ASSISTANT_NAME, ' ').replace(/\s+/g, ' ').trim().replace(/^[,.;:!-]+\s*/, '');
  if (CALL_ASSISTANT_REFUSAL.test(flat) || CALL_ASSISTANT_REFUSAL.test(text) || CALL_ASSISTANT_QUESTION.test(flat)
    || containsCallNegation(text)) return null;
  const target = CONTACT_CALL_TARGET.exec(text)?.[1];
  const contactQuery = target?.split(CONTACT_CALL_STOP)[0]?.trim() || '';
  if (!/^[\p{L}\p{M}'’ -]{1,60}$/u.test(contactQuery) || contactQuery.split(/\s+/).length > 5) return null;
  const purpose = `${CALL_ASSISTANT_COMMAND_PREFIX}${text}`;
  return Array.from(purpose).length <= 280 ? Object.freeze({ contactQuery, purpose }) : null;
}

/** Any other wording: the user's own sentence, without the number, is the brief. */
function looseDirectCallIntent(text: string, phoneNumber: string): LocalConciergeDirectCallIntent | null {
  const command = text.replace(phoneNumber, ' ').replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(command)) return null;
  const purpose = `${CALL_ASSISTANT_COMMAND_PREFIX}${command}`;
  return Array.from(purpose).length <= 280 ? Object.freeze({ phoneNumber, purpose }) : null;
}

/** The structured sentence patterns, which also pin purpose and spoken language. */
function grammarDirectCallIntent(source: string): LocalConciergeDirectCallIntent | null {
  if (directCallSafetyBlocked(source)) return null;
  const profile = directCallLanguageProfileForMessage(source);
  if (!profile) return null;
  // Do not deduplicate: repeating the same E.164 is still a multiple-target
  // instruction and must not be converted into automatic call authority.
  const matches = [...source.matchAll(DIRECT_E164)].map((match) => match[0]);
  if (matches.length !== 1) return null;
  const phoneNumber = matches[0]!;
  const phoneIndex = source.indexOf(phoneNumber);
  const before = source.slice(0, phoneIndex).trim();
  const normalizedBefore = before.replace(/\s+/g, ' ');
  const after = source.slice(phoneIndex + phoneNumber.length).trim();
  const sourceWithoutPhone = `${normalizedBefore} ${after}`.trim().replace(/\s+/g, ' ');
  const afterMarker = profile.purposeMarker.exec(after);
  const markerSource = afterMarker ? after : sourceWithoutPhone;
  const markerMatch = afterMarker || profile.purposeMarker.exec(markerSource);
  if (!markerMatch || markerMatch.index === undefined) return null;
  let request = markerSource.slice(markerMatch.index).replace(profile.purposeLeading, '').trim();
  request = request.replace(/^[\s,.;:!?-]+|[\s]+$/g, '').replace(/\s+/g, ' ');
  if (!request || Array.from(request).length > 220) return null;
  const sourceMarker = profile.purposeMarker.exec(sourceWithoutPhone);
  const prePurposeSource = sourceMarker && sourceMarker.index !== undefined
    ? sourceWithoutPhone.slice(0, sourceMarker.index)
    : '';
  const language = directSpeechLanguageHint(prePurposeSource);
  // A pre-number language phrase is not part of a contact name. Strip only
  // the exact recognized span before applying the existing contact grammar.
  const contactMatch = DIRECT_CONTACT_NAME.exec(
    directContactPrefixWithoutLanguageHint(normalizedBefore, sourceWithoutPhone, language),
  );
  const contact = contactMatch?.[1]?.trim().replace(/\s+/g, ' ') || '';
  const directPurpose = contact
    ? `Confirm with ${contact}: ${request}`
    : `Confirm: ${request}`;
  const purpose = language
    ? directPurposeWithLanguageHint(directPurpose, language)
    : directPurposeWithLanguageTag(directPurpose, profile.languageTag);
  if (!purpose || Array.from(purpose).length > 280 || DIRECT_PRIVATE_CONTROL.test(purpose)) return null;
  return Object.freeze({ phoneNumber, purpose });
}

/**
 * This is the only mint point for user evidence. Callers must supply text from
 * the actual user request, never a tool/model-provided digest. The parser is
 * intentionally narrow: an ambiguous bare “yes” does not become call consent.
 */
export function createUserIntentEvidence(input: {
  campaignId?: string | null;
  owner: CampaignOwner;
  turnId: string;
  userMessage: string;
  now?: number;
}): UserIntentEvidence {
  const now = input.now ?? Date.now();
  const message = typeof input.userMessage === 'string' ? input.userMessage.trim() : '';
  if (!message || message.length > 32_000 || !input.turnId || input.turnId.length > 128) {
    authorityError('The user intent evidence is invalid.', 'local_concierge_evidence_invalid');
  }
  const explicitCallConsent = hasExplicitLocalConciergeCallConsent(message);
  return {
    id: randomUUID(),
    campaignId: input.campaignId || null,
    owner: requireOwner(input.owner),
    turnId: input.turnId,
    messageDigest: digestUserMessage(message),
    createdAt: iso(now),
    explicitCallConsent,
  };
}

export function userDecisionMatches(input: {
  userMessage: string;
  decision: PendingCommitDecision;
  now?: number;
}): { accepted: boolean; digest: string | null; choice: 'approve' | 'decline' | null } {
  const now = input.now ?? Date.now();
  if (input.decision.status !== 'pending' || Date.parse(input.decision.expiresAt) <= now) {
    return { accepted: false, digest: null, choice: null };
  }
  const message = typeof input.userMessage === 'string' ? input.userMessage.trim() : '';
  if (containsBroadAuthorityLanguage(message) || containsExplicitNegation(message)) {
    return { accepted: false, digest: null, choice: null };
  }
  // Later decisions must quote the host decision id and clearly say approve or
  // decline. This avoids treating generic spoken/model “yes” as a commitment.
  const includesDecision = message.includes(input.decision.id);
  const affirmative = ENGLISH_AFFIRMATIVE_DECISION.test(message);
  const negative = containsDeclineLanguage(message);
  // Contradictory wording is intentionally not interpreted. The caller can
  // show the same decision card again rather than guessing which half wins.
  const choice = affirmative === negative ? null : affirmative ? 'approve' : 'decline';
  return {
    accepted: includesDecision && choice !== null,
    digest: includesDecision && choice !== null ? digestUserMessage(message) : null,
    choice,
  };
}

/**
 * A call proposal has the same later-turn proof rule as a booking decision.
 * The exact proposal id and an unambiguous reference to calling are required;
 * a generic approval or a bare "yes" never activates a dial authority.
 */
export function userCallAuthorityMatches(input: {
  userMessage: string;
  proposal: PendingCallAuthority;
  now?: number;
}): { accepted: boolean; digest: string | null } {
  const now = input.now ?? Date.now();
  if (input.proposal.status !== 'pending' || Date.parse(input.proposal.expiresAt) <= now) {
    return { accepted: false, digest: null };
  }
  const message = typeof input.userMessage === 'string' ? input.userMessage.trim() : '';
  if (containsBroadAuthorityLanguage(message) || containsExplicitNegation(message) || containsDeclineLanguage(message)) {
    return { accepted: false, digest: null };
  }
  const includesProposal = message.includes(input.proposal.id);
  const action = ENGLISH_CALL_ACTION.test(message);
  const calling = ENGLISH_CALL.test(message);
  return {
    accepted: includesProposal && action && calling,
    digest: includesProposal && action && calling ? digestUserMessage(message) : null,
  };
}

function exactCandidateSet(campaign: LocalConciergeCampaign, candidateIds: readonly string[]): string[] {
  const result = [...new Set(candidateIds)];
  if (!result.length || result.length > campaign.spec.callBudget.maxAttempts
    || result.some((id) => !AUTHORITY_ID.test(id))
    // A candidate id is not enough to authorize an outbound operation. A
    // corrupt/internal caller must not turn a closed or phone-less discovery
    // record into an authority that a future native adapter might accept.
    || result.some((id) => !campaign.candidates.some((candidate) => (
      candidate.id === id
      && candidate.businessStatus === 'operational'
      && candidate.phoneHash !== null
    )))) {
    authorityError('The proposed call candidates are invalid.', 'local_concierge_call_authority_invalid_targets');
  }
  return result;
}

function sameOpaqueIdList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => constantTimeText(value, right[index] || ''));
}

export function createPendingCallAuthority(input: {
  campaign: LocalConciergeCampaign;
  candidateIds: readonly string[];
  disclosureMode?: CallAuthority['disclosureMode'];
  permittedPiiKeys?: CallAuthority['permittedPiiKeys'];
  expiresAt: string;
  now?: number;
}): PendingCallAuthority {
  const now = input.now ?? Date.now();
  const candidateIds = exactCandidateSet(input.campaign, input.candidateIds);
  requireExpiry(input.expiresAt, now);
  return {
    id: randomUUID(),
    campaignId: input.campaign.id,
    owner: input.campaign.owner,
    intentEvidenceDigest: requireDigest(input.campaign.intentEvidence.messageDigest, 'intent evidence digest'),
    candidateSetVersion: input.campaign.candidateSetVersion,
    candidateIds,
    maxAttempts: input.campaign.spec.callBudget.maxAttempts,
    maxTotalCallDurationMs: input.campaign.spec.callBudget.maxTotalCallDurationMs,
    disclosureMode: input.disclosureMode || 'automation_disclosed',
    permittedPiiKeys: input.permittedPiiKeys || [],
    termsHash: campaignTermsHash({
      candidateSetVersion: input.campaign.candidateSetVersion,
      candidateIds,
      maxAttempts: input.campaign.spec.callBudget.maxAttempts,
      maxTotalCallDurationMs: input.campaign.spec.callBudget.maxTotalCallDurationMs,
    }),
    createdAt: iso(now),
    expiresAt: input.expiresAt,
    status: 'pending',
    approvalEvidenceDigest: null,
  };
}

/**
 * The renderer does not send natural-language authority. It sends only a
 * reviewed proposal identifier after the user clicks the decision control.
 * Mint an opaque nonce-backed digest locally so the durable authority records
 * exactly that click without storing a session id, prose, or any click data
 * that an MCP/model can manufacture.
 */
export function createRendererCallApprovalEvidence(input: {
  campaign: LocalConciergeCampaign;
  proposalId: string;
  owner: CampaignOwner;
  now?: number;
}): RendererCallApprovalEvidence {
  const now = input.now ?? Date.now();
  const proposalId = validAuthorityId(input.proposalId);
  if (!exactOwner(input.campaign.owner, input.owner)) {
    authorityError('The renderer approval does not belong to this campaign owner.', 'local_concierge_call_authority_invalid');
  }
  const id = randomUUID();
  const createdAt = iso(now);
  // `id` is an unreturned, server-generated nonce. Including it means the
  // digest cannot be reconstructed from public campaign/proposal fields.
  const evidenceDigest = createHash('sha256').update([
    'renderer_exact_proposal_click',
    'v1',
    id,
    input.campaign.id,
    proposalId,
    input.owner.provider,
    input.owner.sessionId,
    createdAt,
  ].join('\u0000'), 'utf8').digest('hex');
  return {
    id,
    source: 'renderer_exact_proposal_click',
    campaignId: input.campaign.id,
    proposalId,
    owner: input.owner,
    createdAt,
    evidenceDigest,
  };
}

function createBoundCallAuthority(input: {
  campaign: LocalConciergeCampaign;
  proposal: PendingCallAuthority;
  owner: CampaignOwner;
  approvalEvidenceDigest: string;
  now: number;
}): CallAuthority {
  const { campaign, proposal, owner, now } = input;
  const candidateIds = exactCandidateSet(campaign, proposal.candidateIds);
  const termsHash = campaignTermsHash({
    candidateSetVersion: campaign.candidateSetVersion,
    candidateIds,
    maxAttempts: campaign.spec.callBudget.maxAttempts,
    maxTotalCallDurationMs: campaign.spec.callBudget.maxTotalCallDurationMs,
  });
  if (proposal.campaignId !== campaign.id
    || !exactOwner(proposal.owner, owner)
    || !constantTimeText(proposal.intentEvidenceDigest, campaign.intentEvidence.messageDigest)
    || proposal.candidateSetVersion !== campaign.candidateSetVersion
    || !sameOpaqueIdList(proposal.candidateIds, candidateIds)
    || proposal.maxAttempts !== campaign.spec.callBudget.maxAttempts
    || proposal.maxTotalCallDurationMs !== campaign.spec.callBudget.maxTotalCallDurationMs
    || !constantTimeText(proposal.termsHash, termsHash)) {
    authorityError('The pending call authority changed.', 'local_concierge_call_authority_invalid');
  }
  requireExpiry(proposal.expiresAt, now);
  return {
    id: validAuthorityId(proposal.id), campaignId: campaign.id, owner: campaign.owner,
    intentEvidenceDigest: requireDigest(input.approvalEvidenceDigest, 'approval evidence digest'),
    candidateSetVersion: campaign.candidateSetVersion, candidateIds,
    maxAttempts: campaign.spec.callBudget.maxAttempts,
    maxTotalCallDurationMs: campaign.spec.callBudget.maxTotalCallDurationMs,
    disclosureMode: proposal.disclosureMode,
    permittedPiiKeys: [...proposal.permittedPiiKeys], termsHash,
    createdAt: iso(now), expiresAt: proposal.expiresAt,
    status: 'active', consumedAt: null, revokedAt: null,
  };
}

export function createCallAuthority(input: {
  campaign: LocalConciergeCampaign;
  intentEvidence: UserIntentEvidence;
  candidateIds: readonly string[];
  authorityId?: string;
  disclosureMode?: CallAuthority['disclosureMode'];
  permittedPiiKeys?: CallAuthority['permittedPiiKeys'];
  expiresAt: string;
  now?: number;
}): CallAuthority {
  const now = input.now ?? Date.now();
  const campaign = input.campaign;
  if (!exactOwner(campaign.owner, input.intentEvidence.owner)
    || input.intentEvidence.campaignId !== campaign.id
    || !input.intentEvidence.explicitCallConsent) {
    authorityError('Explicit user call consent is required.', 'local_concierge_call_authority_requires_user_evidence');
  }
  const candidateIds = exactCandidateSet(campaign, input.candidateIds);
  requireExpiry(input.expiresAt, now);
  const termsHash = campaignTermsHash({
    candidateSetVersion: campaign.candidateSetVersion,
    candidateIds,
    maxAttempts: campaign.spec.callBudget.maxAttempts,
    maxTotalCallDurationMs: campaign.spec.callBudget.maxTotalCallDurationMs,
  });
  return {
    id: input.authorityId ? validAuthorityId(input.authorityId) : randomUUID(), campaignId: campaign.id, owner: campaign.owner,
    intentEvidenceDigest: requireDigest(input.intentEvidence.messageDigest, 'intent evidence digest'),
    candidateSetVersion: campaign.candidateSetVersion, candidateIds,
    maxAttempts: campaign.spec.callBudget.maxAttempts,
    maxTotalCallDurationMs: campaign.spec.callBudget.maxTotalCallDurationMs,
    disclosureMode: input.disclosureMode || 'automation_disclosed',
    permittedPiiKeys: input.permittedPiiKeys || [], termsHash,
    createdAt: iso(now), expiresAt: input.expiresAt,
    status: 'active', consumedAt: null, revokedAt: null,
  };
}

/**
 * Turns an inert proposal into a single-use authority only after a trusted
 * route has minted evidence from a later exact user message. MCP callers
 * cannot supply that evidence and therefore cannot self-approve a call.
 */
export function approvePendingCallAuthority(input: {
  campaign: LocalConciergeCampaign;
  proposal: PendingCallAuthority | null;
  owner: CampaignOwner;
  actualUserEvidence: UserIntentEvidence;
  actualUserMessage: string;
  now?: number;
}): { proposal: PendingCallAuthority; authority: CallAuthority } {
  const now = input.now ?? Date.now();
  const proposal = input.proposal;
  if (!proposal || proposal.campaignId !== input.campaign.id || !exactOwner(proposal.owner, input.owner)
    || proposal.status !== 'pending' || Date.parse(proposal.expiresAt) <= now
    || proposal.candidateSetVersion !== input.campaign.candidateSetVersion
    || input.actualUserEvidence.campaignId !== input.campaign.id
    || !exactOwner(input.actualUserEvidence.owner, input.owner)
    || !input.actualUserEvidence.explicitCallConsent) {
    authorityError('The pending call authority is invalid or expired.', 'local_concierge_call_authority_invalid');
  }
  const proof = userCallAuthorityMatches({ userMessage: input.actualUserMessage, proposal, now });
  if (!proof.accepted || !proof.digest || !constantTimeText(proof.digest, input.actualUserEvidence.messageDigest)) {
    authorityError('A later explicit user approval for this exact call proposal is required.', 'local_concierge_call_authority_requires_user_evidence');
  }
  const authority = createBoundCallAuthority({
    campaign: input.campaign,
    proposal,
    owner: input.owner,
    approvalEvidenceDigest: proof.digest,
    now,
  });
  return {
    proposal: { ...proposal, status: 'approved', approvalEvidenceDigest: proof.digest },
    authority,
  };
}

/**
 * A renderer approval is a separate trust path from later user prose. The
 * route is responsible for proving same-origin loopback UI intent and for
 * strictly parsing an exact `{ proposalId }` body before this function runs.
 * This function still rechecks every campaign/proposal/owner binding so an
 * accidental or stale UI card cannot authorize a different candidate set.
 */
export function approvePendingCallAuthorityFromRenderer(input: {
  campaign: LocalConciergeCampaign;
  proposal: PendingCallAuthority | null;
  owner: CampaignOwner;
  proposalId: string;
  now?: number;
}): {
  proposal: PendingCallAuthority;
  authority: CallAuthority;
  evidence: RendererCallApprovalEvidence;
} {
  const now = input.now ?? Date.now();
  const proposal = input.proposal;
  const proposalId = validAuthorityId(input.proposalId);
  if (!proposal || !constantTimeText(proposal.id, proposalId)
    || proposal.campaignId !== input.campaign.id
    || !exactOwner(input.campaign.owner, input.owner)
    || !exactOwner(proposal.owner, input.owner)
    || proposal.status !== 'pending'
    || Date.parse(proposal.expiresAt) <= now
    || proposal.candidateSetVersion !== input.campaign.candidateSetVersion) {
    authorityError('The pending call authority is invalid or expired.', 'local_concierge_call_authority_invalid');
  }
  const evidence = createRendererCallApprovalEvidence({
    campaign: input.campaign,
    proposalId,
    owner: input.owner,
    now,
  });
  const authority = createBoundCallAuthority({
    campaign: input.campaign,
    proposal,
    owner: input.owner,
    approvalEvidenceDigest: evidence.evidenceDigest,
    now,
  });
  return {
    proposal: { ...proposal, status: 'approved', approvalEvidenceDigest: evidence.evidenceDigest },
    authority,
    evidence,
  };
}

export function validateCallAuthority(input: {
  authority: CallAuthority | null;
  campaign: LocalConciergeCampaign;
  authorityId: string;
  owner: CampaignOwner;
  now?: number;
}): CallAuthority {
  const now = input.now ?? Date.now();
  const authority = input.authority;
  const proposal = input.campaign.pendingCallAuthority;
  validAuthorityId(input.authorityId);
  if (!authority || !constantTimeText(authority.id, input.authorityId)
    || authority.campaignId !== input.campaign.id || !exactOwner(authority.owner, input.owner)
    || authority.status !== 'active' || Date.parse(authority.expiresAt) <= now
    || authority.candidateSetVersion !== input.campaign.candidateSetVersion
    || authority.maxAttempts !== input.campaign.spec.callBudget.maxAttempts
    || authority.maxTotalCallDurationMs !== input.campaign.spec.callBudget.maxTotalCallDurationMs
    || authority.candidateIds.length === 0 || authority.candidateIds.length > authority.maxAttempts
    // An active authority must still be the exact authority emitted from the
    // reviewed proposal. This catches owner-local state corruption before a
    // future native adapter sees a candidate set or duration budget.
    || !proposal || proposal.status !== 'approved'
    || !constantTimeText(proposal.id, authority.id)
    || !constantTimeText(proposal.intentEvidenceDigest, input.campaign.intentEvidence.messageDigest)
    || proposal.candidateSetVersion !== authority.candidateSetVersion
    || !sameOpaqueIdList(proposal.candidateIds, authority.candidateIds)
    || proposal.maxAttempts !== authority.maxAttempts
    || proposal.maxTotalCallDurationMs !== authority.maxTotalCallDurationMs
    || proposal.disclosureMode !== authority.disclosureMode
    || !sameOpaqueIdList(proposal.permittedPiiKeys, authority.permittedPiiKeys)
    || !constantTimeText(proposal.termsHash, authority.termsHash)
    || proposal.expiresAt !== authority.expiresAt
    || proposal.approvalEvidenceDigest === null
    || !constantTimeText(proposal.approvalEvidenceDigest, authority.intentEvidenceDigest)
    || authority.candidateIds.some((id) => !input.campaign.candidates.some((candidate) => (
      candidate.id === id
      && candidate.businessStatus === 'operational'
      && candidate.phoneHash !== null
    )))) {
    authorityError('The call authority is invalid, expired, or no longer applies.', 'local_concierge_call_authority_invalid');
  }
  return authority;
}

/** Produces the only valid one-time authority-consumed record. */
export function consumeCallAuthority(authority: CallAuthority, now = Date.now()): CallAuthority {
  if (authority.status !== 'active' || Date.parse(authority.expiresAt) <= now) {
    authorityError('The call authority cannot be consumed.', 'local_concierge_call_authority_invalid');
  }
  return { ...authority, status: 'consumed', consumedAt: iso(now) };
}

export function revokeAuthority<T extends CallAuthority | CommitAuthority>(authority: T | null, now = Date.now()): T | null {
  if (!authority || authority.status !== 'active') return authority;
  return { ...authority, status: 'revoked', revokedAt: iso(now) } as T;
}

export function createCommitAuthority(input: {
  campaign: LocalConciergeCampaign;
  candidateId: string;
  terms: {
    total: CommitAuthority['allowedTotal'];
    deposit: CommitAuthority['allowedDeposit'];
    cancellationDeadline: string | null;
    service: string;
  };
  expiresAt: string;
  permittedPiiKeys?: CommitAuthority['permittedPiiKeys'];
  now?: number;
}): CommitAuthority {
  const now = input.now ?? Date.now();
  if (input.campaign.spec.intent !== 'reservation'
    || !input.campaign.candidates.some((candidate) => candidate.id === input.candidateId)) {
    authorityError('A commit authority cannot be created for this campaign.', 'local_concierge_commit_authority_invalid');
  }
  requireExpiry(input.expiresAt, now);
  return {
    id: randomUUID(), campaignId: input.campaign.id, owner: input.campaign.owner,
    candidateId: input.candidateId,
    termsHash: commitTermsHash(input.terms),
    allowedTotal: input.terms.total, allowedDeposit: input.terms.deposit,
    cancellationDeadline: input.terms.cancellationDeadline,
    permittedPiiKeys: input.permittedPiiKeys || [], createdAt: iso(now), expiresAt: input.expiresAt,
    status: 'active', consumedAt: null, revokedAt: null,
  };
}

export function validateCommitAuthority(input: {
  authority: CommitAuthority | null;
  campaign: LocalConciergeCampaign;
  candidateId: string;
  termsHash: string;
  owner: CampaignOwner;
  now?: number;
}): CommitAuthority {
  const now = input.now ?? Date.now();
  const authority = input.authority;
  if (!authority || authority.campaignId !== input.campaign.id || authority.candidateId !== input.candidateId
    || !exactOwner(authority.owner, input.owner) || authority.status !== 'active'
    || Date.parse(authority.expiresAt) <= now
    || !constantTimeText(authority.termsHash, requireDigest(input.termsHash, 'terms hash'))) {
    authorityError('The commit authority is invalid, expired, or terms changed.', 'local_concierge_commit_authority_invalid');
  }
  return authority;
}

export function consumeCommitAuthority(authority: CommitAuthority, now = Date.now()): CommitAuthority {
  if (authority.status !== 'active' || Date.parse(authority.expiresAt) <= now) {
    authorityError('The commit authority cannot be consumed.', 'local_concierge_commit_authority_invalid');
  }
  return { ...authority, status: 'consumed', consumedAt: iso(now) };
}

export function createPendingCommitDecision(input: {
  campaignId: string;
  candidateId: string;
  terms: unknown;
  expiresAt: string;
  now?: number;
}): PendingCommitDecision {
  const now = input.now ?? Date.now();
  requireExpiry(input.expiresAt, now);
  if (!AUTHORITY_ID.test(input.campaignId) || !AUTHORITY_ID.test(input.candidateId)) {
    authorityError('The decision target is invalid.', 'local_concierge_decision_invalid');
  }
  return {
    id: randomUUID(), campaignId: input.campaignId, candidateId: input.candidateId,
    termsHash: campaignTermsHash(input.terms), createdAt: iso(now), expiresAt: input.expiresAt,
    status: 'pending', decisionEvidenceDigest: null,
  };
}

export function resolvePendingCommitDecision(input: {
  decision: PendingCommitDecision | null;
  decisionId: string;
  owner: CampaignOwner;
  campaign: LocalConciergeCampaign;
  actualUserMessage: string;
  choice: 'approve' | 'decline';
  now?: number;
}): PendingCommitDecision {
  const now = input.now ?? Date.now();
  const decision = input.decision;
  if (!decision || !constantTimeText(decision.id, validAuthorityId(input.decisionId))
    || decision.campaignId !== input.campaign.id || !exactOwner(input.campaign.owner, input.owner)
    || decision.status !== 'pending' || Date.parse(decision.expiresAt) <= now) {
    authorityError('The pending commit decision is invalid or expired.', 'local_concierge_decision_invalid');
  }
  const proof = userDecisionMatches({ userMessage: input.actualUserMessage, decision, now });
  if (!proof.accepted || !proof.digest || proof.choice !== input.choice) {
    authorityError('A later explicit user decision for this exact decision id is required.', 'local_concierge_decision_requires_user_evidence');
  }
  return { ...decision, status: input.choice === 'approve' ? 'approved' : 'declined', decisionEvidenceDigest: proof.digest };
}
