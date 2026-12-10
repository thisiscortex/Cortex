// Product analytics event contract. Names follow GA4 rules (snake_case,
// <= 40 chars). Params carry product/app identifiers and flags only — never
// wallet addresses, emails, prompts, paths, tokens, or other user content.

export type AnalyticsEventName =
  | 'desktop_first_launch'
  | 'desktop_session_start'
  | 'app_store_open'
  | 'app_opened'
  | 'premium_app_click'
  | 'pass_checkout_click'
  | 'referral_dashboard_open'
  | 'wallet_configured'
  | 'onboarding_choice'
  | 'sweet_sign_in_click'
  | 'sweet_signed_in'
  | 'pass_restore_click'
  | 'pass_refresh_click'
  | 'paywall_dismiss'
  | 'subscription_manage_click'
  | 'app_update_click'
  | 'app_uninstall_click'
  | 'sweet_wallet_reset'
  | 'dashboard_app_switch'
  | 'referral_link_generated';

export type AnalyticsParamValue = string | number | boolean;
export type AnalyticsParams = Readonly<Record<string, AnalyticsParamValue>>;

/** `dev` is any build that is not a packaged app, e.g. a source checkout. */
export type AnalyticsBuildChannel = 'dev' | 'packaged';

export function parseBuildChannel(value: unknown): AnalyticsBuildChannel | null {
  return value === 'dev' || value === 'packaged' ? value : null;
}

export interface AnalyticsEvent {
  name: AnalyticsEventName;
  params?: AnalyticsParams;
}

// Events Electron main may relay to the workspace renderer: they happen in
// windows or bridges that do not host the analytics SDK themselves.
// Keep in sync with RELAYED_EVENTS in electron/w3i-analytics-main.js.
const RELAYED_EVENT_NAMES: ReadonlySet<string> = new Set<AnalyticsEventName>([
  'referral_dashboard_open',
  'wallet_configured',
  'sweet_sign_in_click',
  'sweet_wallet_reset',
  'dashboard_app_switch',
  'referral_link_generated',
]);

const MAX_PARAMS = 10;
const MAX_KEY_LENGTH = 40;
const MAX_STRING_LENGTH = 100;

export function sanitizeAnalyticsParams(value: unknown): AnalyticsParams {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const params: Record<string, AnalyticsParamValue> = {};
  for (const [key, raw] of Object.entries(value).slice(0, MAX_PARAMS)) {
    if (!/^[a-z][a-z0-9_]*$/.test(key) || key.length > MAX_KEY_LENGTH) continue;
    if (typeof raw === 'string') params[key] = raw.slice(0, MAX_STRING_LENGTH);
    else if (typeof raw === 'number' && Number.isFinite(raw)) params[key] = raw;
    else if (typeof raw === 'boolean') params[key] = raw;
  }
  return params;
}

/** Validates an event received over IPC; the renderer never trusts its shape. */
export function parseRelayedAnalyticsEvent(value: unknown): AnalyticsEvent | null {
  if (!value || typeof value !== 'object') return null;
  const { name, params } = value as { name?: unknown; params?: unknown };
  if (typeof name !== 'string' || !RELAYED_EVENT_NAMES.has(name)) return null;
  return { name: name as AnalyticsEventName, params: sanitizeAnalyticsParams(params) };
}
