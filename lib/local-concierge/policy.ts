import type { CampaignSpec, LocalConciergeCampaign } from './types';

const BLOCKED_CATEGORY_TERMS = /(?:emergency|ambulance|police|fire|financial|bank|loan|debt|legal|lawyer|court|medical\s*(?:triage|advice)|prescription|government|immigration|employment\s*(?:screen|background))/i;

export class LocalConciergePolicyError extends Error {
  constructor(message: string, readonly code = 'local_concierge_policy_blocked') {
    super(message);
    this.name = 'LocalConciergePolicyError';
  }
}

export function assertLocalConciergeSpecAllowed(spec: CampaignSpec): void {
  const labels = [
    spec.category,
    spec.location.kind === 'explicit_area' ? spec.location.label : '',
    spec.template.kind === 'gas_service' || spec.template.kind === 'vehicle_service' ? spec.template.service : '',
  ].join(' ');
  if (BLOCKED_CATEGORY_TERMS.test(labels)) {
    throw new LocalConciergePolicyError('This request is outside Local Concierge’s supported local-business scope.');
  }
  if (spec.intent === 'reservation' && spec.category !== 'hotel' && spec.category !== 'restaurant') {
    throw new LocalConciergePolicyError('Only hotel and restaurant reservations are supported.');
  }
}

/** Returns a wall-clock policy failure without using device timezone as proof. */
export function contactWindowAllowsNow(campaign: LocalConciergeCampaign, now = Date.now()): boolean {
  const window = campaign.spec.contactWindow;
  if (window.kind === 'anytime') return true;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: campaign.spec.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(now));
  } catch {
    // Invalid / unavailable timezone is treated as no-contact, never as an
    // invitation to call at a potentially inappropriate local time.
    return false;
  }
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return false;
  const localMinute = hour * 60 + minute;
  return localMinute >= window.startMinute && localMinute < window.endMinute;
}

export function hasRequiredReservationIdentity(spec: CampaignSpec): boolean {
  if (spec.intent !== 'reservation') return true;
  const template = spec.template;
  if (template.kind !== 'hotel' && template.kind !== 'restaurant') return false;
  return Boolean(template.guestName || spec.caller?.displayName);
}
