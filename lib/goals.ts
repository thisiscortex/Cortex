import fs from 'fs';
import path from 'path';
import { STATE_DIR } from './paths';
import type { EngineKind } from './engines/types';

/**
 * Per-session "/goal" state: a user-set completion condition that keeps a
 * session working across turns (mirrors Claude Code's `/goal` and Codex's
 * Goals feature) until a fast evaluator model confirms it holds, or the user
 * clears/pauses it.
 */
export type GoalStatus = 'active' | 'paused' | 'achieved' | 'cleared';

export interface GoalRecord {
  key: string;
  provider: EngineKind;
  sessionId: string;
  slug: string;
  condition: string;
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
  achievedAt?: string;
  turns: number;
  lastReason?: string;
  // Rolling log of past turn replies, oldest first. The evaluator has no memory
  // of its own between calls, so this is what lets it judge progress.
  transcriptExcerpt: string[];
}

// Matches the 4,000 character condition limit documented for Claude Code's /goal.
const MAX_CONDITION_LENGTH = 4000;
const MAX_TRANSCRIPT_ENTRIES = 12;
const MAX_ENTRY_LENGTH = 4000;

export const GOALS_FILE = path.join(STATE_DIR, 'goals.json');

// `clear` plus the aliases Claude Code's /goal accepts for it.
export const GOAL_CLEAR_ALIASES = new Set(['clear', 'stop', 'off', 'reset', 'none', 'cancel']);

function goalKey(provider: EngineKind, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

function loadAll(): Record<string, GoalRecord> {
  try {
    return JSON.parse(fs.readFileSync(GOALS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveAll(all: Record<string, GoalRecord>): void {
  fs.writeFileSync(GOALS_FILE, JSON.stringify(all, null, 2));
}

export function getGoal(provider: EngineKind, sessionId: string): GoalRecord | null {
  return loadAll()[goalKey(provider, sessionId)] || null;
}

export function setGoal(provider: EngineKind, sessionId: string, slug: string, condition: string): GoalRecord {
  const all = loadAll();
  const key = goalKey(provider, sessionId);
  const now = new Date().toISOString();
  const record: GoalRecord = {
    key,
    provider,
    sessionId,
    slug,
    condition: condition.slice(0, MAX_CONDITION_LENGTH),
    status: 'active',
    createdAt: now,
    updatedAt: now,
    turns: 0,
    transcriptExcerpt: [],
  };
  all[key] = record;
  saveAll(all);
  return record;
}

export function updateGoal(provider: EngineKind, sessionId: string, patch: Partial<GoalRecord>): GoalRecord | null {
  const all = loadAll();
  const key = goalKey(provider, sessionId);
  const existing = all[key];
  if (!existing) return null;
  const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() };
  all[key] = updated;
  saveAll(all);
  return updated;
}

export function clearGoal(provider: EngineKind, sessionId: string): GoalRecord | null {
  return updateGoal(provider, sessionId, { status: 'cleared' });
}

// Appends one evaluated turn to the goal's history and applies the evaluator's
// verdict. Returns null if no goal record exists for this session.
export function recordTurnEvaluation(
  provider: EngineKind,
  sessionId: string,
  replyExcerpt: string,
  evaluation: { met: boolean; reason: string },
): GoalRecord | null {
  const all = loadAll();
  const key = goalKey(provider, sessionId);
  const existing = all[key];
  if (!existing) return null;
  const transcriptExcerpt = [...existing.transcriptExcerpt, replyExcerpt.slice(0, MAX_ENTRY_LENGTH)]
    .slice(-MAX_TRANSCRIPT_ENTRIES);
  const now = new Date().toISOString();
  const updated: GoalRecord = {
    ...existing,
    turns: existing.turns + 1,
    transcriptExcerpt,
    lastReason: evaluation.reason,
    status: evaluation.met ? 'achieved' : existing.status,
    achievedAt: evaluation.met ? now : existing.achievedAt,
    updatedAt: now,
  };
  all[key] = updated;
  saveAll(all);
  return updated;
}

export type ParsedGoalCommand =
  | { kind: 'status' }
  | { kind: 'clear' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'set'; condition: string };

const GOAL_COMMAND_RE = /^\/goal\b\s*([\s\S]*)$/i;

// Recognizes the `/goal`, `/goal clear` (+ aliases), `/goal pause`, `/goal
// resume`, and `/goal <condition>` forms. Returns null for anything else,
// including a message that merely mentions "/goal" mid-sentence.
export function parseGoalCommand(message: string): ParsedGoalCommand | null {
  const match = GOAL_COMMAND_RE.exec(message.trim());
  if (!match) return null;
  const rest = match[1].trim();
  if (!rest) return { kind: 'status' };
  const lower = rest.toLowerCase();
  if (GOAL_CLEAR_ALIASES.has(lower)) return { kind: 'clear' };
  if (lower === 'pause') return { kind: 'pause' };
  if (lower === 'resume') return { kind: 'resume' };
  return { kind: 'set', condition: rest };
}

export function formatGoalStatus(goal: GoalRecord | null): string {
  if (!goal || goal.status === 'cleared') return 'No goal is active for this session.';
  const start = goal.status === 'achieved' && goal.achievedAt ? goal.achievedAt : new Date().toISOString();
  const duration = formatDuration(new Date(start).getTime() - new Date(goal.createdAt).getTime());
  const headline = goal.status === 'achieved'
    ? `Goal achieved: "${goal.condition}"`
    : goal.status === 'paused'
    ? `Goal paused: "${goal.condition}"`
    : `Goal active: "${goal.condition}"`;
  const lines = [headline, `Duration: ${duration}`, `Turns evaluated: ${goal.turns}`];
  if (goal.lastReason) lines.push(`Last check: ${goal.lastReason}`);
  return lines.join('\n');
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
