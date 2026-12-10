'use client';

import type { TurnBaseline } from './types';


export interface DiffLine {
  kind: 'meta' | 'hunk' | 'context' | 'add' | 'del';
  text: string;
  oldNo?: number;
  newNo?: number;
}

export function parseTranscriptPatch(diff: string): DiffLine[] {
  return diff.split('\n').filter((line, index, lines) => (
    line || index < lines.length - 1
  )).map((text): DiffLine => {
    if (text.startsWith('***') || text.startsWith('@@')) return { kind: 'hunk', text };
    if (text.startsWith('+')) return { kind: 'add', text };
    if (text.startsWith('-')) return { kind: 'del', text };
    return { kind: 'context', text };
  });
}

export function parseUnifiedDiff(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const text of diff.split('\n')) {
    if (!text && lines.length && lines[lines.length - 1].text === '') continue;
    const hunk = text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      lines.push({ kind: 'hunk', text });
      continue;
    }
    if (
      text.startsWith('diff --git') ||
      text.startsWith('index ') ||
      text.startsWith('--- ') ||
      text.startsWith('+++ ') ||
      text.startsWith('new file mode') ||
      text.startsWith('deleted file mode') ||
      text.startsWith('similarity index') ||
      text.startsWith('rename from') ||
      text.startsWith('rename to')
    ) {
      lines.push({ kind: 'meta', text });
      continue;
    }
    if (text.startsWith('+')) {
      lines.push({ kind: 'add', text, newNo });
      newNo += 1;
      continue;
    }
    if (text.startsWith('-')) {
      lines.push({ kind: 'del', text, oldNo });
      oldNo += 1;
      continue;
    }
    lines.push({ kind: 'context', text, oldNo, newNo });
    oldNo += 1;
    newNo += 1;
  }
  return lines;
}

export function fileStatusLabel(status: string): string {
  if (status === 'A') return 'A';
  if (status === 'D') return 'D';
  if (status === 'R') return 'R';
  if (status === 'C') return 'C';
  if (status === 'T') return 'T';
  return 'M';
}

export function fileStatusClass(status: string): string {
  const value = status.charAt(0).toLowerCase();
  if (value === 'a' || value === 'd' || value === 'r' || value === 'c' || value === 't') return value;
  return 'm';
}

export function shortPath(value: string): string {
  const parts = value.split('/').filter(Boolean);
  if (parts.length <= 2) return value || '/';
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

export function formatReviewTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatReviewDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function mergeTurnBaselines(items: TurnBaseline[]): TurnBaseline[] {
  const byId = new Map<string, TurnBaseline>();
  for (const item of items) {
    if (!item?.baselineId) continue;
    const preferred = byId.get(item.baselineId);
    byId.set(item.baselineId, preferred ? { ...item, ...preferred } : item);
  }
  return Array.from(byId.values())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}
