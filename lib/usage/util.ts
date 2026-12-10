import path from 'path';
import type { UsageTokenBuckets, UsageTokensForApi } from './types';

export const EMPTY_TOKEN_BUCKETS: UsageTokenBuckets = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
};

export function emptyTokenBuckets(): UsageTokenBuckets {
  return { ...EMPTY_TOKEN_BUCKETS };
}

export function addTokenBuckets(target: UsageTokenBuckets, source: UsageTokenBuckets): UsageTokenBuckets {
  target.input += safeNumber(source.input);
  target.output += safeNumber(source.output);
  target.cacheRead += safeNumber(source.cacheRead);
  target.cacheWrite5m += safeNumber(source.cacheWrite5m);
  target.cacheWrite1h += safeNumber(source.cacheWrite1h);
  return target;
}

export function apiTokens(tokens: UsageTokenBuckets): UsageTokensForApi {
  const cacheWrite = safeNumber(tokens.cacheWrite5m) + safeNumber(tokens.cacheWrite1h);
  return {
    input: safeNumber(tokens.input),
    output: safeNumber(tokens.output),
    cacheRead: safeNumber(tokens.cacheRead),
    cacheWrite5m: safeNumber(tokens.cacheWrite5m),
    cacheWrite1h: safeNumber(tokens.cacheWrite1h),
    cacheWrite,
    total: safeNumber(tokens.input) + safeNumber(tokens.output) + safeNumber(tokens.cacheRead) + cacheWrite,
  };
}

export function tokenTotal(tokens: UsageTokenBuckets): number {
  return apiTokens(tokens).total;
}

export function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

export function localDay(timestamp: string): string | null {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function dateDaysAgo(days: number): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return localDay(date.toISOString()) || date.toISOString().slice(0, 10);
}

export function todayDay(): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return localDay(date.toISOString()) || date.toISOString().slice(0, 10);
}

export function projectLabel(cwd: string): string {
  const normalized = cwd.replace(/[\\/]+$/, '');
  const base = path.basename(normalized);
  return base || cwd;
}

export function isUnderDir(candidate: string, dir: string): boolean {
  const relative = path.relative(path.resolve(dir), path.resolve(candidate));
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

export function firstLine(text: string, max = 80): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  return `${line.slice(0, Math.max(0, max - 3)).trim()}...`;
}
