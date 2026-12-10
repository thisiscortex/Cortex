import { execFile } from 'child_process';
import os from 'os';
import { AGY_NO_AUTO_UPDATE_ENV, findAgyBin } from '../paths';
import { isolatedProviderEnv } from '../ai-trader-inference/process';
import type { UsageQuotaBucket, UsageQuotaWindow } from './types';
import { plausibleResetAt } from './quota-windows';

export interface AntigravityQuotaSnapshot {
  timestamp: string;
  groups: UsageQuotaBucket[];
}

const WINDOWS: Record<string, number> = { '5h': 300, weekly: 10080 };
const UNAVAILABLE = 'Could not read Antigravity subscription limits. Run /usage in the Antigravity CLI to check your account.';
const SIGNED_OUT = 'Not signed in to Antigravity. Run `agy` and sign in, then refresh.';
const SIGNED_OUT_PATTERN = /sign(?:ed)?[ -]?in|log(?:ged)?[ -]?in|unauthenticated|not authenticated|authenticat|credential|api key/i;
const NOT_INSTALLED = 'Antigravity CLI was not found on this machine, so subscription limits cannot be read.';

/** Read the CLI's built-in command, without a model turn or credential access. */
export function fetchAntigravityQuota(): Promise<AntigravityQuotaSnapshot> {
  return new Promise((resolve, reject) => {
    execFile(findAgyBin(), ['-p', '/usage', '--output-format', 'json', '--print-timeout', '5s'], {
      cwd: os.tmpdir(),
      env: isolatedProviderEnv(AGY_NO_AUTO_UPDATE_ENV),
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 512 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      // Never forward CLI stderr, process arguments or account data into logs/routes;
      // it is only matched here to tell a signed-out CLI from a failed read.
      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        reject(new Error(code === 'ENOENT' ? NOT_INSTALLED : SIGNED_OUT_PATTERN.test(`${stdout}\n${stderr}`) ? SIGNED_OUT : UNAVAILABLE));
        return;
      }
      try {
        const quota = parseAntigravityQuota(JSON.parse(stdout));
        if (!quota) throw new Error(UNAVAILABLE);
        resolve(quota);
      } catch { reject(new Error(SIGNED_OUT_PATTERN.test(`${stdout}\n${stderr}`) ? SIGNED_OUT : UNAVAILABLE)); }
    });
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

/** Accept only measured windows from a successful, zero-turn native /usage result. */
export function parseAntigravityQuota(value: unknown, now = Date.now()): AntigravityQuotaSnapshot | null {
  const result = record(value);
  const command = record(result?.command);
  const groups = record(command?.data)?.groups;
  if (result?.status !== 'SUCCESS' || result.num_turns !== 0 || result.conversation_id
    || command?.name !== 'usage' || !Array.isArray(groups) || groups.length > 32) return null;

  const timestamp = new Date(now).toISOString();
  const parsed: UsageQuotaBucket[] = [];
  const names = new Set<string>();
  for (const value of groups) {
    const group = record(value);
    if (typeof group?.name !== 'string' || !group.name.trim() || group.name.length > 160
      || /[\x00-\x1f\x7f]/.test(group.name) || names.has(group.name)
      || !Array.isArray(group.buckets) || group.buckets.length > 16) continue;
    const bucket: UsageQuotaBucket = { limitId: group.name, limitName: group.name, timestamp };
    for (const value of group.buckets) {
      const source = record(value);
      const minutes = typeof source?.window === 'string' && Object.hasOwn(WINDOWS, source.window) ? WINDOWS[source.window] : undefined;
      const fraction = source?.remaining_fraction;
      if (!minutes || typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      const resetMs = typeof source?.reset_time === 'string' ? Date.parse(source.reset_time) : NaN;
      const window: UsageQuotaWindow = {
        usedPercent: (1 - fraction) * 100,
        windowMinutes: minutes,
        resetsAt: Number.isFinite(resetMs) && resetMs > 0 ? plausibleResetAt(Math.floor(resetMs / 1000), minutes, now) : 0,
      };
      const key = minutes === 300 ? 'primary' : 'secondary';
      // An ambiguous duplicate cannot silently replace a quota with a healthier value.
      if (bucket[key]) return null;
      bucket[key] = window;
    }
    if (!bucket.primary && !bucket.secondary) continue;
    names.add(group.name);
    parsed.push(bucket);
  }
  return parsed.length ? { timestamp, groups: parsed } : null;
}
