import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDivePlanEligible } from './voice/dive-plan-gate';

/**
 * Whether this machine's ChatGPT account qualifies for the Skyreverse
 * priority lane (a "pro" plan, the same rule as the Dive button), used ONLY to auto-prefer skydive-reverse for
 * sessions that never picked a backend. An explicit backend choice always
 * wins, and a reservation-time 401/403 still fails closed with a clear
 * tool error. Never throws, never logs secrets.
 */

export const SKYDIVE_REVERSE_ENTITLEMENT_TTL_MS = 24 * 3600 * 1000;
/** An outage marker (`reason: 'unavailable'`) is retried much sooner than a refusal. */
export const SKYDIVE_REVERSE_OUTAGE_TTL_MS = 10 * 60 * 1000;

export function skyreverseEntitlementCachePath(env: Record<string, string | undefined> = process.env): string {
  const override = env.SKYREVERSE_ENTITLEMENT_FILE?.trim();
  if (override) return override;
  return path.join(os.homedir(), '.cortex-ai-sessions', 'skydive-reverse-entitlement.json');
}

/** Operator/test pin: SKYREVERSE_ENTITLED=1 forces entitled, =0 forces not. */
export function pinnedSkyreverseEntitlement(env: Record<string, string | undefined> = process.env): boolean | null {
  if (env.SKYREVERSE_ENTITLED === '1') return true;
  if (env.SKYREVERSE_ENTITLED === '0') return false;
  return null;
}

/** JWT payload without verification: the plan claim is not a secret check. */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function planFromPayload(payload: Record<string, unknown>): string | null {
  const auth = payload['https://api.openai.com/auth'];
  if (typeof auth === 'object' && auth !== null) {
    const plan = (auth as Record<string, unknown>).chatgpt_plan_type;
    if (typeof plan === 'string' && plan) return plan;
  }
  return null;
}

/**
 * ChatGPT plan name from the same ~/.codex/auth.json the skyreverse binary
 * authenticates with; null = unknown (missing file, bad JSON, no plan claim).
 */
export function readCodexPlan(
  authPath: string = path.join(os.homedir(), '.codex', 'auth.json'),
  readFile: (filePath: string) => string = (filePath) => fs.readFileSync(filePath, 'utf8'),
): string | null {
  let raw: string;
  try {
    raw = readFile(authPath);
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const tokens = (parsed as Record<string, unknown>).tokens;
  if (typeof tokens !== 'object' || tokens === null) return null;
  const record = tokens as Record<string, unknown>;
  for (const key of ['id_token', 'access_token']) {
    const token = record[key];
    if (typeof token !== 'string' || !token) continue;
    const payload = decodeJwtPayload(token);
    if (!payload) continue;
    const plan = planFromPayload(payload);
    if (plan) return plan;
  }
  return null;
}

/** true = pro-family plan, false = any other plan, null = unknown. */
export function planSkyreverseEntitlement(
  authPath?: string,
  readFile?: (filePath: string) => string,
): boolean | null {
  const plan = readCodexPlan(authPath, readFile);
  return plan === null ? null : isDivePlanEligible(plan);
}

/**
 * Whether the account's plan may use Skyreverse at all, and which plan it is.
 * `eligible: null` = unknown plan. The env pin wins. Ignores the failure
 * marker: picking Skyreverse again is how the user retries after one.
 */
export function skyreversePlanAccess(
  env: Record<string, string | undefined> = process.env,
  authPath?: string,
  readFile?: (filePath: string) => string,
): { eligible: boolean | null; plan: string | null } {
  const plan = readCodexPlan(authPath, readFile);
  const eligible = pinnedSkyreverseEntitlement(env) ?? (plan === null ? null : isDivePlanEligible(plan));
  return { eligible, plan };
}

export type SkyreverseEntitlementRecord = { entitled: boolean; checkedAt: number; reason?: string };

/** Sticky cache (mostly the auth-failure negative the MCP tool records). Stale or unreadable reads as null. */
export function readSkyreverseEntitlementCache(
  env: Record<string, string | undefined> = process.env,
  now: number = Date.now(),
  readFile: (filePath: string) => string = (filePath) => fs.readFileSync(filePath, 'utf8'),
): SkyreverseEntitlementRecord | null {
  let raw: string;
  try {
    raw = readFile(skyreverseEntitlementCachePath(env));
  } catch {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Partial<SkyreverseEntitlementRecord>;
    if (typeof record.entitled !== 'boolean' || typeof record.checkedAt !== 'number') return null;
    const ttlMs = record.reason === 'unavailable' ? SKYDIVE_REVERSE_OUTAGE_TTL_MS : SKYDIVE_REVERSE_ENTITLEMENT_TTL_MS;
    if (!Number.isFinite(record.checkedAt) || now - record.checkedAt > ttlMs) return null;
    return { entitled: record.entitled, checkedAt: record.checkedAt, ...(typeof record.reason === 'string' ? { reason: record.reason } : {}) };
  } catch {
    return null;
  }
}

/** True while a recorded refusal or outage says to run another backend instead. The env pin wins. */
export function isSkyreverseUnavailable(env: Record<string, string | undefined> = process.env): boolean {
  if (pinnedSkyreverseEntitlement(env) === true) return false;
  return readSkyreverseEntitlementCache(env)?.entitled === false;
}

/** The user picked Skyreverse again: try it instead of the recorded failure. */
export function clearSkyreverseUnavailable(env: Record<string, string | undefined> = process.env): void {
  try {
    fs.rmSync(skyreverseEntitlementCachePath(env), { force: true });
  } catch {
    /* entitlement caching is advisory */
  }
}

/** Best-effort write; failures must not break computer-use resolution. */
export function writeSkyreverseEntitlementCache(
  record: SkyreverseEntitlementRecord,
  env: Record<string, string | undefined> = process.env,
): void {
  try {
    const filePath = skyreverseEntitlementCachePath(env);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(record));
  } catch {
    /* entitlement caching is advisory */
  }
}

/** Priority input: env pin > fresh sticky cache > local plan > fail-closed false. */
export function isSkyreverseEntitled(
  options: {
    env?: Record<string, string | undefined>;
    now?: number;
    authPath?: string;
    readFile?: (filePath: string) => string;
  } = {},
): boolean {
  try {
    const env = options.env ?? process.env;
    const now = options.now ?? Date.now();
    const readFile = options.readFile ?? ((filePath: string) => fs.readFileSync(filePath, 'utf8'));
    const pinned = pinnedSkyreverseEntitlement(env);
    if (pinned !== null) return pinned;
    const cached = readSkyreverseEntitlementCache(env, now, readFile);
    if (cached) return cached.entitled;
    const plan = planSkyreverseEntitlement(options.authPath, readFile);
    if (plan !== null) return plan;
    return false;
  } catch {
    return false;
  }
}
