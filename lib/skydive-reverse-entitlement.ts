import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Whether this machine's ChatGPT account qualifies for the Skyreverse
 * priority lane (paid plan), used ONLY to auto-prefer skydive-reverse for
 * sessions that never picked a backend. An explicit backend choice always
 * wins, and a reservation-time 401/403 still fails closed with a clear
 * tool error. Never throws, never logs secrets.
 */

export const SKYDIVE_REVERSE_ENTITLEMENT_TTL_MS = 24 * 3600 * 1000;
const FREE_PLANS = new Set(['free']);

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
 * Local tier signal from the same ~/.codex/auth.json the skyreverse binary
 * authenticates with. true = paid plan, false = explicitly free,
 * null = unknown (missing file, bad JSON, no plan claim).
 */
export function planSkyreverseEntitlement(
  authPath: string = path.join(os.homedir(), '.codex', 'auth.json'),
  readFile: (filePath: string) => string = (filePath) => fs.readFileSync(filePath, 'utf8'),
): boolean | null {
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
    if (!plan) continue;
    return !FREE_PLANS.has(plan.toLowerCase());
  }
  return null;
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
    if (!Number.isFinite(record.checkedAt) || now - record.checkedAt > SKYDIVE_REVERSE_ENTITLEMENT_TTL_MS) return null;
    return { entitled: record.entitled, checkedAt: record.checkedAt, ...(typeof record.reason === 'string' ? { reason: record.reason } : {}) };
  } catch {
    return null;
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
