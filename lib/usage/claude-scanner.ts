import fs from 'fs';
import { readUsageLines } from './read-lines';
import path from 'path';
import { GOAL_EVAL_DIR, PROJECTS_DIR } from '@/lib/paths';
import { cwdToSlug, slugToCwd } from '@/lib/sessions';
import type { UsageEvent, UsageFileSummary, UsageSessionTitle, UsageTokenBuckets } from './types';
import { safeNumber, stringValue } from './util';

interface ClaudeParseResult {
  events: UsageEvent[];
  sessionTitles?: UsageSessionTitle[];
  warnings?: string[];
}

export function listClaudeUsageFiles(): string[] {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const evalSlug = cwdToSlug(GOAL_EVAL_DIR);
  const out: string[] = [];

  let dirs: string[];
  try {
    dirs = fs.readdirSync(PROJECTS_DIR);
  } catch {
    return out;
  }

  for (const slug of dirs) {
    if (slug === evalSlug) continue;
    const dir = path.join(PROJECTS_DIR, slug);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(dir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.endsWith('.jsonl')) out.push(path.join(dir, entry));
    }
  }

  return out;
}

export async function parseClaudeUsageFile(filePath: string, stat: fs.Stats): Promise<UsageFileSummary> {
  const result = await parseClaudeFile(filePath);
  return {
    provider: 'claude',
    filePath,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    events: result.events,
    sessionTitles: result.sessionTitles,
    warnings: result.warnings,
  };
}

async function parseClaudeFile(filePath: string): Promise<ClaudeParseResult> {
  const warnings: string[] = [];
  const slug = path.basename(path.dirname(filePath));
  const slugCwd = slugToCwd(slug);
  const sessionIdFromFile = path.basename(filePath).replace(/\.jsonl$/i, '');
  const deduped = new Map<string, UsageEvent>();
  const sessionTitles = new Map<string, string>();

  let missingDedupKey = 0;
  let lineNo = 0;
  for await (const line of readUsageLines(filePath)) {
    lineNo++;
    if (!line.trim()) continue;

    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.type === 'ai-title' && typeof entry.aiTitle === 'string') {
      sessionTitles.set(sessionIdFromFile, entry.aiTitle);
      continue;
    }

    if (entry.type !== 'assistant') continue;
    if (isSyntheticOrZeroError(entry)) continue;

    const usage = entry.message?.usage;
    if (!usage || typeof usage !== 'object') continue;

    const model = stringValue(entry.message?.model) || 'unknown-claude-model';
    const timestamp = stringValue(entry.timestamp);
    if (!timestamp) continue;

    const cwd = stringValue(entry.cwd) || slugCwd || slug;
    const sessionId = stringValue(entry.sessionId) || sessionIdFromFile;
    const tokens = claudeUsageTokens(usage);
    const event: UsageEvent = {
      provider: 'claude',
      model,
      timestamp,
      cwd,
      sessionId,
      tokens,
    };

    const messageId = stringValue(entry.message?.id);
    const requestId = stringValue(entry.requestId) || stringValue(entry.request_id);
    const dedupKey = messageId && requestId ? `claude:${messageId}:${requestId}` : undefined;
    const key = dedupKey || `line:${lineNo}`;
    if (dedupKey) event.dedupKey = dedupKey;
    if (!messageId || !requestId) missingDedupKey++;
    deduped.set(key, event);
  }

  if (missingDedupKey) {
    warnings.push(`${missingDedupKey} Claude usage entries lacked message/request ids; kept them without cross-line dedupe.`);
  }

  return {
    events: Array.from(deduped.values()),
    sessionTitles: Array.from(sessionTitles.entries()).map(([sessionId, title]) => ({ sessionId, title })),
    warnings: warnings.length ? warnings : undefined,
  };
}

function isSyntheticOrZeroError(entry: any): boolean {
  return (
    entry.message?.model === '<synthetic>' ||
    (
      entry.isApiErrorMessage === false &&
      entry.message?.container === null &&
      entry.message?.usage?.input_tokens === 0 &&
      entry.message?.usage?.output_tokens === 0
    )
  );
}

function claudeUsageTokens(usage: any): UsageTokenBuckets {
  const cacheCreation = safeNumber(usage.cache_creation_input_tokens);
  let cacheWrite5m = safeNumber(usage.cache_creation?.ephemeral_5m_input_tokens);
  let cacheWrite1h = safeNumber(usage.cache_creation?.ephemeral_1h_input_tokens);

  if (cacheCreation > 0 && cacheWrite5m + cacheWrite1h === 0) {
    cacheWrite5m = cacheCreation;
  } else if (cacheCreation > cacheWrite5m + cacheWrite1h) {
    cacheWrite5m += cacheCreation - cacheWrite5m - cacheWrite1h;
  }

  return {
    input: safeNumber(usage.input_tokens),
    output: safeNumber(usage.output_tokens),
    cacheRead: safeNumber(usage.cache_read_input_tokens),
    cacheWrite5m,
    cacheWrite1h,
  };
}
