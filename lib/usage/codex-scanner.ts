import fs from 'fs';
import os from 'os';
import path from 'path';
import { readUsageLines } from './read-lines';
import { mergeCodexQuotas, parseCodexTranscriptQuota } from './quota-windows';
import { CODEX_SESSIONS_DIR, GOAL_EVAL_DIR, META_CODEX_SESSIONS_DIR } from '@/lib/paths';
import type {
  UsageEvent,
  UsageFileSummary,
  UsageQuotaSnapshot,
  UsageSessionTitle,
  UsageTokenBuckets,
} from './types';
import { firstLine, isUnderDir, safeNumber, stringValue } from './util';

type AppServerUsageProvider = 'codex' | 'meta';
export const APP_SERVER_USAGE_PARSER_VERSION = 1;

export function listCodexUsageFiles(): string[] {
  return walkRolloutFiles(CODEX_SESSIONS_DIR);
}

export function listMetaUsageFiles(): string[] {
  return walkRolloutFiles(META_CODEX_SESSIONS_DIR);
}

export async function parseCodexUsageFile(filePath: string, stat: fs.Stats): Promise<UsageFileSummary> {
  const result = await parseAppServerFile(filePath, 'codex');
  return {
    provider: 'codex',
    parserVersion: APP_SERVER_USAGE_PARSER_VERSION,
    filePath,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    events: result.events,
    sessionTitles: result.sessionTitles,
    quota: result.quota,
    warnings: result.warnings,
  };
}

export async function parseMetaUsageFile(filePath: string, stat: fs.Stats): Promise<UsageFileSummary> {
  const result = await parseAppServerFile(filePath, 'meta');
  return {
    provider: 'meta',
    parserVersion: APP_SERVER_USAGE_PARSER_VERSION,
    filePath,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    events: result.events,
    sessionTitles: result.sessionTitles,
    warnings: result.warnings,
  };
}

function walkRolloutFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkRolloutFiles(full));
    else if (entry.isFile() && /^rollout-.*\.jsonl(?:\.zst)?$/i.test(entry.name)) out.push(full);
  }
  return out;
}

async function parseAppServerFile(filePath: string, provider: AppServerUsageProvider): Promise<{
  events: UsageEvent[];
  sessionTitles?: UsageSessionTitle[];
  quota?: UsageQuotaSnapshot;
  warnings?: string[];
}> {
  const warnings: string[] = [];
  let cwd: string | null = null;
  let sessionId: string | null = sessionIdFromFilePath(filePath);
  let model: string | null = null;
  let title: string | null = null;
  let latestQuota: UsageQuotaSnapshot | undefined;
  let finalTotalUsage: any = null;
  const rawSum = {
    input_tokens: 0,
    cached_input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
  };
  let skippedMissingLast = 0;
  let skippedUnsplittable = 0;
  let skippedDuplicate = 0;
  let mismatchedTotals = 0;
  let previousTokenCountSignature: string | null = null;
  const events: UsageEvent[] = [];

  for await (const line of readUsageLines(filePath)) {
    if (!line.trim()) continue;

    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
    const type = String(payload.type || entry.type || '');

    if (type === 'session_meta' || type === 'thread.started') {
      sessionId =
        sessionId ||
        stringValue(payload.session_id) ||
        stringValue(payload.sessionId) ||
        stringValue(payload.id) ||
        stringValue(entry.thread_id);
      cwd = stringValue(payload.cwd) || stringValue(entry.cwd) || cwd;
      model = modelFromPayload(payload) || model;
      continue;
    }

    if (type === 'turn_context') {
      cwd = stringValue(payload.cwd) || stringValue(entry.cwd) || cwd;
      model = modelFromPayload(payload) || model;
      continue;
    }

    if (!title) {
      const maybeTitle = titleFromEvent(entry, payload, type);
      if (maybeTitle) title = maybeTitle;
    }

    if (entry.type !== 'event_msg' || type !== 'token_count') continue;

    const timestamp = stringValue(entry.timestamp) || stringValue(payload.timestamp);
    const quota = provider === 'codex' ? parseQuotaSnapshot(payload.rate_limits, timestamp) : undefined;
    if (quota) latestQuota = mergeCodexQuotas([...(latestQuota ? [latestQuota] : []), quota]) || undefined;
    if (!timestamp) continue;

    const usage = payload.info?.last_token_usage;
    if (!usage || typeof usage !== 'object') {
      skippedMissingLast++;
      previousTokenCountSignature = null;
      continue;
    }

    finalTotalUsage = payload.info?.total_token_usage || finalTotalUsage;
    const signature = tokenCountSignature(usage, payload.info?.total_token_usage);
    if (signature && signature === previousTokenCountSignature) {
      skippedDuplicate++;
      continue;
    }
    previousTokenCountSignature = signature;

    const inputTokens = safeNumber(usage.input_tokens);
    const outputTokens = safeNumber(usage.output_tokens);
    const totalTokens = safeNumber(usage.total_tokens);
    const cachedInputTokens = Math.min(inputTokens, safeNumber(usage.cached_input_tokens));
    const cacheWriteInputTokens = Math.min(inputTokens - cachedInputTokens, safeNumber(usage.cache_write_input_tokens));
    if (inputTokens + outputTokens === 0 && totalTokens > 0) {
      skippedUnsplittable++;
      continue;
    }
    if (totalTokens > 0 && Math.abs(inputTokens + outputTokens - totalTokens) > 1) {
      mismatchedTotals++;
    }

    rawSum.input_tokens += inputTokens;
    rawSum.cached_input_tokens += cachedInputTokens;
    rawSum.output_tokens += outputTokens;
    rawSum.total_tokens += totalTokens || inputTokens + outputTokens;

    const effectiveCwd = cwd || os.homedir();
    const effectiveSessionId =
      sessionId ||
      stringValue(payload.session_id) ||
      stringValue(payload.sessionId) ||
      stringValue(entry.thread_id) ||
      path.basename(filePath).replace(/^rollout-/, '').replace(/\.jsonl(?:\.zst)?$/i, '');
    const effectiveModel = model || modelFromPayload(payload) || `unknown-${provider}-model`;
    const tokens: UsageTokenBuckets = {
      input: inputTokens - cachedInputTokens - cacheWriteInputTokens,
      output: outputTokens,
      cacheRead: cachedInputTokens,
      // Codex's 30m cache-write bucket uses the same price slot (not a Claude TTL).
      cacheWrite5m: cacheWriteInputTokens,
      cacheWrite1h: 0,
    };

    if (!isUnderDir(effectiveCwd, GOAL_EVAL_DIR)) {
      events.push({
        provider,
        model: effectiveModel,
        timestamp,
        cwd: effectiveCwd,
        sessionId: effectiveSessionId,
        tokens,
      });
    }
  }

  const providerLabel = appServerProviderLabel(provider);
  if (skippedMissingLast) warnings.push(`${skippedMissingLast} ${providerLabel} token_count events had no last_token_usage.`);
  if (skippedUnsplittable) warnings.push(`${skippedUnsplittable} ${providerLabel} token_count events only had total_tokens and were skipped.`);
  if (skippedDuplicate) warnings.push(`${skippedDuplicate} ${providerLabel} token_count events repeated the previous token payload and were skipped.`);
  if (mismatchedTotals) warnings.push(`${mismatchedTotals} ${providerLabel} token_count events had input+output != total.`);
  if (finalTotalUsage?.total_tokens && rawSum.total_tokens) {
    const drift = Math.abs(rawSum.total_tokens - safeNumber(finalTotalUsage.total_tokens)) / safeNumber(finalTotalUsage.total_tokens);
    if (drift > 0.01) {
      warnings.push(`${providerLabel} last_token_usage sum differs from final total_token_usage by ${(drift * 100).toFixed(1)}%.`);
    }
  }

  return {
    events,
    sessionTitles: title && sessionId ? [{ sessionId, title }] : undefined,
    quota: latestQuota,
    warnings: warnings.length ? warnings : undefined,
  };
}

function appServerProviderLabel(provider: AppServerUsageProvider): string {
  return provider === 'meta' ? 'Meta' : 'Codex';
}

function tokenCountSignature(lastUsage: any, totalUsage: any): string {
  return JSON.stringify({
    last: canonicalTokenUsage(lastUsage),
    total: totalUsage && typeof totalUsage === 'object' ? canonicalTokenUsage(totalUsage) : null,
  });
}

function canonicalTokenUsage(usage: any): Record<string, number> {
  return {
    input_tokens: safeNumber(usage?.input_tokens),
    cached_input_tokens: safeNumber(usage?.cached_input_tokens),
    cache_write_input_tokens: safeNumber(usage?.cache_write_input_tokens),
    output_tokens: safeNumber(usage?.output_tokens),
    reasoning_output_tokens: safeNumber(usage?.reasoning_output_tokens),
    total_tokens: safeNumber(usage?.total_tokens),
  };
}

function sessionIdFromFilePath(filePath: string): string | null {
  const match = path.basename(filePath).match(
    /rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.jsonl(?:\.zst)?)?$/i,
  );
  return match?.[1] || null;
}

function modelFromPayload(payload: any): string | null {
  return (
    stringValue(payload.model) ||
    stringValue(payload.model_id) ||
    stringValue(payload.modelId) ||
    stringValue(payload.model_slug) ||
    null
  );
}

function parseQuotaSnapshot(rateLimits: unknown, timestamp: string | null): UsageQuotaSnapshot | undefined {
  return parseCodexTranscriptQuota(rateLimits, timestamp);
}

function titleFromEvent(entry: any, payload: any, type: string): string | null {
  if (entry.type === 'event_msg' && (type === 'agent_message' || type === 'user_message')) return null;
  const role = payload.role || payload.item?.role || entry.role || entry.item?.role;
  if (role !== 'user' && type !== 'user_message') return null;
  const item = payload.item || entry.item || payload.message || entry.message || payload;
  const text = extractText(item) || extractText(payload);
  if (!text || isEnvironmentContextMessage(text)) return null;
  return firstLine(text, 60);
}

function extractText(value: any): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if (typeof value.text === 'string') return value.text;
  if (typeof value.message === 'string') return value.message;
  if (typeof value.content === 'string') return value.content;
  if (Array.isArray(value.content)) return value.content.map(extractText).filter(Boolean).join('');
  if (Array.isArray(value.parts)) return value.parts.map(extractText).filter(Boolean).join('');
  return '';
}

function isEnvironmentContextMessage(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith('<environment_context>') && /^<environment_context>[\s\S]*<\/environment_context>$/.test(trimmed);
}
