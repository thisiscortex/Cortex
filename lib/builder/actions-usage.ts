// GitHub Actions minutes for the opt-in Windows build.
//
// The Windows build runs in the user's source repository on GitHub Actions and
// spends that account's included minutes, so Builder shows how many are left
// before the user ticks the box. GitHub only reports usage to a token that may
// read billing (the classic `user` scope, or "Plan: read" on a fine-grained
// token; `admin:org` for an organization); Builder's normal `repo` + `workflow`
// token gets a 404, which is reported as `no-access` with how to grant it, never
// as an error. Public repositories run on standard runners for free.
//
// Numbers are estimates: usage is counted in Linux-minute equivalents (Windows
// minutes count twice, macOS ten times), as GitHub does for included minutes.

import { githubRequest, type GitHubError } from './http';
import { resolveAuthToken } from './auth';
import { activeTargetRecord, type JobSnapshot } from './store';

export type ActionsUsageState = 'ok' | 'free' | 'no-access' | 'error';

export interface ActionsUsage {
  state: ActionsUsageState;
  /** Account that pays for the source repository's runs. */
  owner: string;
  ownerType: 'User' | 'Organization';
  /** Billing month the numbers cover, `YYYY-MM`. */
  period: string;
  /** Minutes counted against the included allowance this month (Windows ×2). */
  usedMinutes: number | null;
  /** Included minutes of the account's plan; null when the plan is unknown. */
  includedMinutes: number | null;
  remainingMinutes: number | null;
  /** GitHub already billed minutes beyond the allowance this month. */
  paidMinutes: number | null;
  /** Minutes one Windows build is expected to use. */
  windowsBuildMinutes: number;
  /** The estimate comes from the last Windows run, not the default. */
  windowsBuildMeasured: boolean;
  /** One sentence for the user. */
  detail: string;
  /** What to do to let Builder read usage (no-access only). */
  grantHint: string | null;
  fetchedAt: number;
}

/** Billing multipliers GitHub applies to included minutes. */
const MULTIPLIERS: Record<string, number> = { windows: 2, macos: 10 };
/** One Windows build when no run has been measured yet: ~20 min wall time, ×2. */
export const DEFAULT_WINDOWS_BUILD_MINUTES = 40;
/** Included minutes per plan (private repositories, standard runners). */
const INCLUDED_BY_PLAN: Record<string, number> = {
  free: 2000,
  pro: 3000,
  team: 3000,
  business: 50000,
  enterprise: 50000,
};
const CACHE_MS = 5 * 60_000;
const GRANT_GH = 'Run `gh auth refresh -h github.com -s user` in Terminal, then check again.';
const GRANT_PAT = 'Give the token the `user` scope (classic) or "Plan: read" (fine-grained), then check again.';
const GRANT_ORG = 'Reading an organization\'s usage needs an owner\'s token with `admin:org` (classic) or "Plan: read" for the organization.';

function multiplier(os: string): number {
  return MULTIPLIERS[os.toLowerCase().replace(/^actions_/, '').replace(/_.*$/, '')] ?? 1;
}

export function includedMinutesForPlan(plan: string | null | undefined): number | null {
  if (!plan) return null;
  return INCLUDED_BY_PLAN[plan.toLowerCase()] ?? null;
}

interface LegacyActionsBilling {
  total_minutes_used?: number;
  total_paid_minutes_used?: number;
  included_minutes?: number;
  minutes_used_breakdown?: Record<string, number>;
}

interface UsageItem {
  product?: string;
  sku?: string;
  unitType?: string;
  grossQuantity?: number;
  quantity?: number;
  netQuantity?: number;
}

/** Usage from the legacy `settings/billing/actions` endpoint (minutes already weighted). */
export function usageFromLegacy(body: LegacyActionsBilling): { used: number; paid: number; included: number | null } {
  let used = Number(body.total_minutes_used);
  if (!Number.isFinite(used)) {
    used = Object.entries(body.minutes_used_breakdown || {}).reduce((sum, [os, minutes]) => sum + Number(minutes || 0) * multiplier(os), 0);
  }
  const included = Number(body.included_minutes);
  return {
    used: Math.round(used),
    paid: Math.round(Number(body.total_paid_minutes_used) || 0),
    included: Number.isFinite(included) && included > 0 ? included : null,
  };
}

/** Usage from the enhanced-billing `usage/summary` (or `usage`) endpoint: raw
 *  minutes per SKU, weighted here. `netQuantity` is what was billed. */
export function usageFromItems(items: UsageItem[]): { used: number; paid: number } {
  let used = 0;
  let paid = 0;
  for (const item of items) {
    if (String(item.product || '').toLowerCase() !== 'actions') continue;
    if (!/minute/i.test(String(item.unitType || ''))) continue;
    const weight = multiplier(String(item.sku || ''));
    used += Number(item.grossQuantity ?? item.quantity ?? 0) * weight;
    paid += Number(item.netQuantity ?? 0) * weight;
  }
  return { used: Math.round(used), paid: Math.round(paid) };
}

/** Minutes one Windows build costs, from the last Windows run's wall time when known. */
export function windowsBuildEstimate(runDurationMs: number | null | undefined, privateRepo: boolean): { minutes: number; measured: boolean } {
  if (!privateRepo) return { minutes: 0, measured: false };
  if (!runDurationMs || runDurationMs <= 0) return { minutes: DEFAULT_WINDOWS_BUILD_MINUTES, measured: false };
  return { minutes: Math.ceil(runDurationMs / 60_000) * MULTIPLIERS.windows, measured: true };
}

function period(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function notReadable(error: unknown): boolean {
  const status = (error as GitHubError)?.status;
  return status === 401 || status === 403 || status === 404 || status === 410;
}

async function lastWindowsRunMs(token: string, repo: string, job: JobSnapshot | null): Promise<number | null> {
  const runId = job?.windows?.runId;
  if (!runId || job?.windows?.sourceRepo !== repo) return null;
  try {
    const { body } = await githubRequest<{ run_duration_ms?: number }>(`https://api.github.com/repos/${repo}/actions/runs/${runId}/timing`, {}, token);
    return Number(body?.run_duration_ms) || null;
  } catch {
    return null;
  }
}

async function readUsage(token: string, owner: string, ownerType: 'User' | 'Organization'): Promise<{ used: number; paid: number; included: number | null }> {
  const api = 'https://api.github.com';
  const legacy = ownerType === 'User' ? `${api}/users/${owner}/settings/billing/actions` : `${api}/orgs/${owner}/settings/billing/actions`;
  try {
    return usageFromLegacy((await githubRequest<LegacyActionsBilling>(legacy, {}, token)).body);
  } catch (error) {
    if (!notReadable(error)) throw error;
  }
  // Accounts on GitHub's enhanced billing platform only answer here.
  const now = new Date();
  const base = ownerType === 'User' ? `${api}/users/${owner}/settings/billing/usage` : `${api}/organizations/${owner}/settings/billing/usage`;
  const query = `year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`;
  let items: UsageItem[];
  try {
    items = (await githubRequest<{ usageItems?: UsageItem[] }>(`${base}/summary?${query}&product=actions`, {}, token)).body?.usageItems || [];
  } catch (error) {
    if ((error as GitHubError)?.status !== 404) throw error;
    items = (await githubRequest<{ usageItems?: UsageItem[] }>(`${base}?${query}`, {}, token)).body?.usageItems || [];
  }
  return { ...usageFromItems(items), included: null };
}

async function planName(token: string, owner: string, ownerType: 'User' | 'Organization'): Promise<string | null> {
  try {
    const url = ownerType === 'User' ? 'https://api.github.com/user' : `https://api.github.com/orgs/${owner}`;
    const { body } = await githubRequest<{ plan?: { name?: string } }>(url, {}, token);
    return body?.plan?.name || null;
  } catch {
    return null;
  }
}

const cache = new Map<string, ActionsUsage>();

/** Actions minutes of the account that owns the active target's source repository. */
export async function actionsUsage(options: { refresh?: boolean } = {}): Promise<ActionsUsage> {
  const record = activeTargetRecord();
  const repo = record.selectedRepo?.fullName;
  if (!repo) throw new Error('Choose a source repository first');
  const cached = cache.get(repo);
  if (cached && !options.refresh && Date.now() - cached.fetchedAt < CACHE_MS) return cached;

  const auth = await resolveAuthToken();
  const token = auth.accessToken;
  const { body: info } = await githubRequest<{ private?: boolean; owner?: { login?: string; type?: string } }>(`https://api.github.com/repos/${repo}`, {}, token);
  const owner = info?.owner?.login || repo.split('/')[0];
  const ownerType = info?.owner?.type === 'Organization' ? 'Organization' : 'User';
  const privateRepo = info?.private !== false;
  const estimate = windowsBuildEstimate(await lastWindowsRunMs(token, repo, record.lastJob), privateRepo);
  const base = {
    owner,
    ownerType,
    period: period(),
    windowsBuildMinutes: estimate.minutes,
    windowsBuildMeasured: estimate.measured,
    fetchedAt: Date.now(),
  } as const;

  let usage: ActionsUsage;
  if (!privateRepo) {
    usage = {
      ...base,
      state: 'free',
      usedMinutes: null,
      includedMinutes: null,
      remainingMinutes: null,
      paidMinutes: null,
      detail: `${repo} is public: GitHub Actions runs on standard runners are free.`,
      grantHint: null,
    };
  } else {
    try {
      const read = await readUsage(token, owner, ownerType);
      const included = read.included ?? includedMinutesForPlan(await planName(token, owner, ownerType));
      const remaining = included === null ? null : Math.max(0, included - read.used);
      usage = {
        ...base,
        state: 'ok',
        usedMinutes: read.used,
        includedMinutes: included,
        remainingMinutes: remaining,
        paidMinutes: read.paid,
        detail: remaining === null
          ? `${read.used.toLocaleString('en-US')} minutes used this month by ${owner}.`
          : `${remaining.toLocaleString('en-US')} of ${included!.toLocaleString('en-US')} included minutes left this month.`,
        grantHint: null,
      };
    } catch (error) {
      const readable = !notReadable(error);
      usage = {
        ...base,
        state: readable ? 'error' : 'no-access',
        usedMinutes: null,
        includedMinutes: null,
        remainingMinutes: null,
        paidMinutes: null,
        detail: readable
          ? `GitHub did not return Actions usage: ${String((error as Error).message || error).slice(0, 160)}`
          : 'This GitHub login cannot read Actions usage.',
        grantHint: readable ? null : ownerType === 'Organization' ? GRANT_ORG : auth.kind === 'pat' ? GRANT_PAT : GRANT_GH,
      };
    }
  }
  cache.set(repo, usage);
  return usage;
}

/** Safety-check row: advisory, since a spending limit can still pay for the run. */
export function actionsUsageCheck(usage: ActionsUsage): { ok: boolean; detail: string } {
  if (usage.state === 'free') return { ok: true, detail: 'public repository: free' };
  if (usage.state !== 'ok' || usage.remainingMinutes === null) {
    return { ok: true, detail: `${usage.detail} One Windows build uses about ${usage.windowsBuildMinutes} minutes.` };
  }
  const enough = usage.remainingMinutes >= usage.windowsBuildMinutes;
  return {
    ok: enough,
    detail: enough
      ? `${usage.remainingMinutes.toLocaleString('en-US')} minutes left; this build uses about ${usage.windowsBuildMinutes}`
      : `Only ${usage.remainingMinutes.toLocaleString('en-US')} minutes left and this build uses about ${usage.windowsBuildMinutes}: it may be skipped unless a spending limit covers it`,
  };
}
