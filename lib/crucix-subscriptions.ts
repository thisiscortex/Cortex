import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CRUCIX_SUBSCRIPTIONS_FILE } from './paths';
import {
  CRUCIX_SEVERITY_ORDER,
  type CrucixEvent,
  type CrucixSeverity,
  type CrucixSignalKind,
} from './crucix-events';
import type { PermissionMode } from './engines/types';

/**
 * Autonomy for a newly created subscription.
 *
 * 'full' means a dispatched turn executes without confirmation. Note what
 * triggers these turns: `signals.new[].text` is the verbatim body of a post from
 * a public Telegram channel, so with 'full' an action can be initiated by input
 * an attacker can author for free. Cortex downgrades voice turns to 'default'
 * for exactly this reason (see the comment in the session route). Set per
 * subscription so the choice is explicit and revocable.
 */
export const DEFAULT_CRUCIX_PERMISSION_MODE: PermissionMode = 'full';

// Bindings from Crucix signals to a conversation + a user-authored skill.
//
// Stored the way native-automations.json is: one owner-only JSON file under
// STATE_DIR, versioned, atomically written, so the Next server and the Electron
// main process can both read it without a database.

export interface CrucixSubscriptionTarget {
  provider: string;
  /**
   * Working directory for the conversation. Each subscription gets its own
   * workspace under CRUCIX_WORKSPACES_DIR rather than a real project, because
   * these turns run unattended and usually with full permissions.
   */
  cwd: string;
  /**
   * Null until the first dispatch creates the conversation. Resolved once and
   * then reused, so every later event lands in the same thread and the user can
   * read the subscription's whole history in one place.
   */
  slug: string | null;
  sessionId: string | null;
}

export interface CrucixSubscriptionFilter {
  /** Empty = every kind. */
  kinds: CrucixSignalKind[];
  minSeverity: CrucixSeverity;
  /** Glob-ish key patterns ('*' wildcard). Empty include = everything. */
  includeKeys: string[];
  excludeKeys: string[];
  /** Empty = both directions. */
  directions: ('up' | 'down')[];
  minAbsPctChange: number | null;
}

export interface CrucixSubscriptionRate {
  maxTurnsPerHour: number;
  minSecondsBetweenTurns: number;
  maxQueueDepth: number;
  overflow: 'coalesce' | 'drop_oldest';
}

export interface CrucixSubscriptionState {
  lastFiredAt: string | null;
  lastEventId: string | null;
  /** ISO timestamps of dispatches inside the trailing hour. */
  firedWindow: string[];
  droppedSinceLastTurn: number;
  lastError: string | null;
  /** Identities already live when the subscription was created (seed on create). */
  seededIdentities: string[] | null;
}

export interface CrucixSubscription {
  id: string;
  name: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  target: CrucixSubscriptionTarget;
  filter: CrucixSubscriptionFilter;
  skill: { dirName: string; skillName: string };
  rate: CrucixSubscriptionRate;
  /**
   * How much the dispatched turn may do on its own.
   *
   *  'full'    — executes autonomously; no approval prompts are raised.
   *  'default' — tool calls needing approval are auto-denied (no human is
   *              watching), so the skill can only propose.
   *  'plan'    — read-only planning.
   *
   * Recorded per subscription rather than read from global settings so a Crucix
   * turn's autonomy is inspectable in one file, and so raising it here does not
   * silently raise it for every other conversation in Cortex.
   */
  permissionMode: PermissionMode;
  state: CrucixSubscriptionState;
}

interface SubscriptionFile {
  version: 1;
  subscriptions: CrucixSubscription[];
}

export function defaultCrucixFilter(): CrucixSubscriptionFilter {
  return {
    // Crucix subscriptions are Live News + OSINT subscriptions. Collector health,
    // source counts, and market metrics remain visible in Crucix itself but do
    // not wake an agent conversation.
    kinds: ['news_item_new'],
    minSeverity: 'moderate',
    includeKeys: [],
    excludeKeys: [],
    directions: [],
    minAbsPctChange: null,
  };
}

export function defaultCrucixRate(): CrucixSubscriptionRate {
  return {
    maxTurnsPerHour: 6,
    minSecondsBetweenTurns: 120,
    maxQueueDepth: 20,
    overflow: 'coalesce',
  };
}

function defaultState(): CrucixSubscriptionState {
  return {
    lastFiredAt: null,
    lastEventId: null,
    firedWindow: [],
    droppedSinceLastTurn: 0,
    lastError: null,
    seededIdentities: null,
  };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function normalize(raw: unknown): CrucixSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  if (typeof r.id !== 'string' || !r.target || typeof r.target !== 'object') return null;
  const { provider, cwd, slug, sessionId } = r.target as Record<string, unknown>;
  if (typeof provider !== 'string' || typeof cwd !== 'string') return null;

  const filter = { ...defaultCrucixFilter(), ...(r.filter || {}) } as CrucixSubscriptionFilter;
  return {
    id: r.id,
    name: typeof r.name === 'string' && r.name.trim() ? r.name : 'Crucix subscription',
    enabled: r.enabled !== false,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString(),
    target: {
      provider,
      cwd,
      slug: typeof slug === 'string' && slug ? slug : null,
      sessionId: typeof sessionId === 'string' && sessionId ? sessionId : null,
    },
    filter: {
      // Empty was the legacy "all Crucix signals" setting. Migrate it to the
      // product's news-only contract so existing subscriptions stop reacting to
      // source degradation immediately after upgrade.
      kinds: Array.isArray(filter.kinds) && filter.kinds.length > 0
        ? filter.kinds
        : ['news_item_new'],
      minSeverity: filter.minSeverity in CRUCIX_SEVERITY_ORDER ? filter.minSeverity : 'high',
      includeKeys: Array.isArray(filter.includeKeys) ? filter.includeKeys : [],
      excludeKeys: Array.isArray(filter.excludeKeys) ? filter.excludeKeys : [],
      directions: Array.isArray(filter.directions) ? filter.directions : [],
      minAbsPctChange: typeof filter.minAbsPctChange === 'number' ? filter.minAbsPctChange : null,
    },
    skill: {
      dirName: typeof r.skill?.dirName === 'string' ? r.skill.dirName : '',
      skillName: typeof r.skill?.skillName === 'string' ? r.skill.skillName : '',
    },
    rate: { ...defaultCrucixRate(), ...(r.rate || {}) },
    permissionMode: r.permissionMode === 'full' || r.permissionMode === 'approve-all' || r.permissionMode === 'plan' || r.permissionMode === 'default'
      ? r.permissionMode
      : DEFAULT_CRUCIX_PERMISSION_MODE,
    state: { ...defaultState(), ...(r.state || {}) },
  };
}

export function loadCrucixSubscriptions(): CrucixSubscription[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(CRUCIX_SUBSCRIPTIONS_FILE, 'utf8')) as SubscriptionFile;
    if (!Array.isArray(parsed?.subscriptions)) return [];
    return parsed.subscriptions.map(normalize).filter((s): s is CrucixSubscription => s !== null);
  } catch {
    return [];
  }
}

export function saveCrucixSubscriptions(subscriptions: CrucixSubscription[]): void {
  fs.mkdirSync(path.dirname(CRUCIX_SUBSCRIPTIONS_FILE), { recursive: true });
  const body: SubscriptionFile = { version: 1, subscriptions };
  const tmp = `${CRUCIX_SUBSCRIPTIONS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, CRUCIX_SUBSCRIPTIONS_FILE);
}

export function newSubscriptionId(): string {
  return `crx_${crypto.randomUUID()}`;
}

/**
 * Queue key. Conversation-scoped once resolved, so two subscriptions sharing a
 * conversation cannot interleave turns into one CLI session. Before the
 * conversation exists it falls back to the subscription id — which also keeps
 * two unresolved subscriptions from racing to create the same thread.
 */
export function conversationKey(subscriptionId: string, target: CrucixSubscriptionTarget): string {
  if (!target.slug || !target.sessionId) return `pending:${subscriptionId}`;
  return `${target.provider}:${target.slug}:${target.sessionId}`;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  // Escape everything, then re-enable '*' as the only wildcard.
  const source = `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*')}$`;
  try {
    return new RegExp(source, 'i').test(value);
  } catch {
    return false;
  }
}

/** Does this event pass the subscription's filter? */
export function matchesSubscription(event: CrucixEvent, subscription: CrucixSubscription): boolean {
  const f = subscription.filter;

  if (f.kinds.length > 0 && !f.kinds.includes(event.kind)) return false;
  if (CRUCIX_SEVERITY_ORDER[event.severity] < CRUCIX_SEVERITY_ORDER[f.minSeverity]) return false;
  if (f.excludeKeys.some((pattern) => globMatch(pattern, event.key))) return false;
  if (f.includeKeys.length > 0 && !f.includeKeys.some((pattern) => globMatch(pattern, event.key))) return false;

  // Direction and percentage gates only constrain events that carry them, so a
  // narrow metric filter never silently swallows nuclear anomalies.
  if (f.directions.length > 0 && event.direction && !f.directions.includes(event.direction)) return false;
  if (f.minAbsPctChange !== null && event.pctChange !== null
    && Math.abs(event.pctChange) < f.minAbsPctChange) return false;

  return true;
}

/** Dispatches inside the trailing hour, used by the rate cap. */
export function recentFireCount(subscription: CrucixSubscription, now = Date.now()): number {
  return subscription.state.firedWindow.filter((iso) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) && now - t < 3_600_000;
  }).length;
}

export function pruneFiredWindow(window: string[], now = Date.now()): string[] {
  return window.filter((iso) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) && now - t < 3_600_000;
  });
}
