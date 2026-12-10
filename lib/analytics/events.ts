// Product analytics event contract. Names follow GA4 rules (snake_case,
// <= 40 chars). Params carry identifiers and flags only — never emails,
// prompts, paths, tokens, or other user content.

export type AnalyticsEventName =
  | 'desktop_first_launch'
  | 'desktop_session_start';

export type AnalyticsParamValue = string | number | boolean;
export type AnalyticsParams = Readonly<Record<string, AnalyticsParamValue>>;

/** `dev` is any build that is not a packaged app, e.g. a source checkout. */
export type AnalyticsBuildChannel = 'dev' | 'packaged';

export function parseBuildChannel(value: unknown): AnalyticsBuildChannel | null {
  return value === 'dev' || value === 'packaged' ? value : null;
}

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
