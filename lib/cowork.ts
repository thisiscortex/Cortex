import fs from 'fs';
import path from 'path';
import { stripBrowserMemory } from './browser-memory';
import { chatMessageUsage } from './message-usage';
import { COWORK_DIR } from './paths';
import type { ChatMessage, CoworkSessionSummary } from './types';
import type { UsageTokenBuckets } from './usage/types';

/**
 * Parse a Cowork (Claude Desktop) audit log into chat messages. The audit
 * format stamps each entry with `_audit_timestamp` rather than `timestamp`.
 */
export function readAuditJsonl(auditPath: string): ChatMessage[] {
  const lines = fs.readFileSync(auditPath, 'utf8').trim().split('\n').filter(Boolean);
  const messages: ChatMessage[] = [];

  for (const line of lines) {
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.type === 'user') {
      const content = entry.message && entry.message.content;
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
            : '';
      if (text) messages.push({ role: 'user', text: stripBrowserMemory(text), timestamp: entry._audit_timestamp });
    }

    if (entry.type === 'assistant') {
      const content = entry.message && entry.message.content;
      if (!Array.isArray(content)) continue;
      const text = content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      const toolUses = content
        .filter((b: any) => b.type === 'tool_use')
        .map((b: any) => ({ name: b.name, input: b.input }));
      const usage = entry.message?.usage && typeof entry.message.usage === 'object'
        ? entry.message.usage
        : null;
      const model = typeof entry.message?.model === 'string' ? entry.message.model : '';
      if (text || toolUses.length) {
        messages.push({
          role: 'assistant',
          text,
          toolUses,
          usage: usage && model ? chatMessageUsage(model, claudeUsageTokens(usage)) : undefined,
          timestamp: entry._audit_timestamp,
        });
      }
    }
  }

  return messages;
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

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Enumerate all Cowork sessions across accounts/projects, newest first. */
export function listCoworkSessions(): CoworkSessionSummary[] {
  if (!fs.existsSync(COWORK_DIR)) return [];

  const sessions: CoworkSessionSummary[] = [];

  for (const accountId of fs.readdirSync(COWORK_DIR)) {
    const accountDir = path.join(COWORK_DIR, accountId);
    if (!fs.statSync(accountDir).isDirectory()) continue;

    for (const projectId of fs.readdirSync(accountDir)) {
      const projectDir = path.join(accountDir, projectId);
      if (!fs.statSync(projectDir).isDirectory()) continue;

      for (const entry of fs.readdirSync(projectDir)) {
        if (!entry.startsWith('local_') || !entry.endsWith('.json')) continue;

        const metaPath = path.join(projectDir, entry);
        const sessionDirName = entry.replace('.json', '');
        const auditPath = path.join(projectDir, sessionDirName, 'audit.jsonl');

        if (!fs.existsSync(auditPath)) continue;

        let meta: any = {};
        try {
          meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        } catch {
          /* ignore malformed meta */
        }

        const stat = fs.statSync(auditPath);
        sessions.push({
          id: sessionDirName,
          accountId,
          projectId,
          title: meta.title || sessionDirName.slice(0, 8) + '...',
          initialMessage: meta.initialMessage || '',
          mtime: stat.mtimeMs,
        });
      }
    }
  }

  sessions.sort((a, b) => b.mtime - a.mtime);
  return sessions;
}

/** Resolve a Cowork audit path, guarding against path traversal. */
export function resolveAuditPath(
  accountId: string,
  projectId: string,
  sessionId: string,
): string | null {
  const auditPath = path.join(COWORK_DIR, accountId, projectId, sessionId, 'audit.jsonl');
  const resolved = path.resolve(auditPath);
  if (!resolved.startsWith(path.resolve(COWORK_DIR) + path.sep)) return null;
  return resolved;
}

/** Read the session title from its sibling meta file, falling back to the id. */
export function readCoworkTitle(
  accountId: string,
  projectId: string,
  sessionId: string,
): string {
  const metaPath = path.join(COWORK_DIR, accountId, projectId, sessionId + '.json');
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')).title || sessionId;
  } catch {
    return sessionId;
  }
}
