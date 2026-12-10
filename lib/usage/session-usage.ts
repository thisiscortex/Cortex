import fs from 'node:fs/promises';
import { getEngine } from '@/lib/engines';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { allUsageEvents, summarizeUsageEvents } from './aggregate';
import { parseAntigravityUsageFile } from './antigravity-scanner';
import { parseClaudeUsageFile } from './claude-scanner';
import { parseCodexUsageFile, parseMetaUsageFile } from './codex-scanner';
import type { UsageEvent, UsageFileSummary, UsageProvider, UsageScanIndex } from './types';

type UsageSupport = { supported: true; provider: UsageProvider } | { supported: false; reason: string };
const SUPPORT: Record<EngineKind, UsageSupport> = {
  claude: { supported: true, provider: 'claude' },
  codex: { supported: true, provider: 'codex' },
  meta: { supported: true, provider: 'meta' },
  antigravity: { supported: true, provider: 'antigravity' },
  local: { supported: false, reason: 'Local LLM transcripts do not record token usage for the Usage dashboard yet.' },
  grok: { supported: false, reason: 'Grok CLI transcripts do not record token usage for the Usage dashboard yet.' },
  kimi: { supported: false, reason: 'Kimi CLI transcripts do not record token usage for the Usage dashboard yet.' },
};

export async function readCurrentSessionUsage(input: {
  provider: EngineKind; slug: string; sessionId: string; scope: 'session' | 'last-message' | 'both';
  completedBefore?: number;
  engine?: Pick<Engine, 'getSessionFilePath' | 'getContextStatus'>;
}) {
  const { provider, slug, sessionId, scope } = input;
  const support = SUPPORT[provider];
  const asOf = new Date().toISOString();
  const engine = input.engine || getEngine(provider);
  let contextStatus = null;
  try { contextStatus = await engine.getContextStatus?.({ slug, sessionId }) ?? null; } catch { /* Usage still works without context data. */ }
  const context = contextStatus && Number.isFinite(contextStatus.usedTokens) && Number.isFinite(contextStatus.limitTokens)
    ? { usedTokens: contextStatus.usedTokens, limitTokens: contextStatus.limitTokens } : null;
  if (!support.supported) return { supported: false as const, provider, reason: support.reason, context, asOf };
  const filePath = engine.getSessionFilePath?.(slug, sessionId);
  if (!filePath) throw new Error('The current session transcript is unavailable.');
  const stat = await fs.lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The current session transcript is not a regular file.');
  const parsers = {
    claude: parseClaudeUsageFile,
    codex: parseCodexUsageFile,
    meta: parseMetaUsageFile,
    antigravity: parseAntigravityUsageFile,
  } satisfies Record<UsageProvider, (filePath: string, stat: import('node:fs').Stats) => Promise<UsageFileSummary>>;
  const parsed = await parsers[support.provider](filePath, stat);
  const index: UsageScanIndex = { scannedAt: asOf, files: { [filePath]: parsed } };
  const events = allUsageEvents(index).filter((event) => event.provider === support.provider && event.sessionId === sessionId);
  const byModel = new Map<string, UsageEvent[]>();
  for (const event of events) {
    const group = byModel.get(event.model) || [];
    group.push(event);
    byModel.set(event.model, group);
  }
  // Antigravity estimates user/tool input too; only its output records are replies.
  const isAssistant = (event: UsageEvent) => provider !== 'antigravity' || event.tokens.output > 0;
  const completedEvents = events.filter((event) => isAssistant(event)
    && (input.completedBefore === undefined || Date.parse(event.timestamp) < input.completedBefore));
  const latest = completedEvents.reduce<UsageEvent | null>((previous, event) =>
    !previous || event.timestamp >= previous.timestamp ? event : previous, null);
  return {
    supported: true as const, provider, sessionId, asOf,
    ...(scope !== 'last-message' ? { session: {
      ...summarizeUsageEvents(events),
      assistantMessages: events.filter(isAssistant).length,
      byModel: Array.from(byModel, ([model, modelEvents]) => ({ model, ...summarizeUsageEvents(modelEvents) })),
    } } : {}),
    ...(scope !== 'session' ? { lastMessage: latest ? {
      model: latest.model, timestamp: latest.timestamp, ...summarizeUsageEvents([latest]),
    } : null } : {}),
    context,
    note: 'Usage excludes subagents and may omit the current in-progress reply. Cost is estimated API-equivalent USD at current list prices, not a subscription charge.',
    warnings: parsed.warnings || [],
  };
}
