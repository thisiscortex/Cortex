import fs from 'node:fs';
import path from 'node:path';
import { clearCodexRolloutHeaderFacts, codexSessionSlugFromRolloutFile, codexSubagentSessionInfo, readRolloutText } from './engines/codex';
import { getEngine } from './engines';
import { readCliSession, resolveSessionPath } from './sessions';
import type { Conversation, SubagentRef, SubagentStatus } from './types';
import type { SubagentProvider } from './subagent-support';
import { clearMuseSubagentCaches, listMuseSubagents, readMuseSubagentConversation } from './meta-model-api/muse-code-subagents';

const CODEX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAUDE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_CODEX_REGISTRIES = 64;

interface CodexRegistryCacheEntry {
  revision: string;
  agents: SubagentRef[];
}

interface SubagentProcessCaches {
  codexRegistries: Map<string, CodexRegistryCacheEntry>;
}

// Route modules may be bundled more than once. Retain only compact derived
// registries across those copies, never provider transcript text or raw rows.
const subagentShared = globalThis as typeof globalThis & {
  __cortexSubagentProcessCaches?: SubagentProcessCaches;
  __cortexSubagentRegistryReadProbe?: (filePath: string) => void;
};
const subagentCaches = (subagentShared.__cortexSubagentProcessCaches ??= { codexRegistries: new Map() });

export function clearSubagentServerCaches(): void {
  subagentCaches.codexRegistries.clear();
  clearCodexRolloutHeaderFacts();
  clearMuseSubagentCaches();
}

function notFound(): never {
  throw Object.assign(new Error('Sub-agent not found.'), { status: 404 });
}

function jsonl(file: string): Array<Record<string, any>> | null {
  try {
    const source = file.endsWith('.zst') ? readRolloutText(file) : fs.readFileSync(file, 'utf8');
    if (source === null) return null;
    return source.split('\n').flatMap((line) => {
      if (!line) return [];
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  } catch { return null; }
}

function sourceRevision(file: string): string | null {
  try {
    const stat = fs.statSync(file);
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
  } catch {
    return null;
  }
}

function cloneSubagents(agents: readonly SubagentRef[]): SubagentRef[] {
  return agents.map((agent) => ({ ...agent }));
}

function cachedCodexRegistry(file: string, sessionId: string, revision: string): SubagentRef[] | null {
  const key = `${file}\0${sessionId}`;
  const cached = subagentCaches.codexRegistries.get(key);
  if (!cached || cached.revision !== revision) return null;
  subagentCaches.codexRegistries.delete(key);
  subagentCaches.codexRegistries.set(key, cached);
  return cloneSubagents(cached.agents);
}

function cacheCodexRegistry(file: string, sessionId: string, revision: string, agents: readonly SubagentRef[]): void {
  const key = `${file}\0${sessionId}`;
  subagentCaches.codexRegistries.delete(key);
  subagentCaches.codexRegistries.set(key, { revision, agents: cloneSubagents(agents) });
  while (subagentCaches.codexRegistries.size > MAX_CODEX_REGISTRIES) {
    subagentCaches.codexRegistries.delete(subagentCaches.codexRegistries.keys().next().value!);
  }
}

function claudeParentPath(slug: string, sessionId: string): string {
  if (!CODEX_ID.test(sessionId) || !slug || slug.includes('/') || slug.includes('\\')) notFound();
  const file = resolveSessionPath(slug, sessionId);
  if (!file || !fs.existsSync(file)) notFound();
  return file;
}

function codexParentPath(slug: string, sessionId: string): string {
  if (!CODEX_ID.test(sessionId)) notFound();
  const file = getEngine('codex').getSessionFilePath?.(slug, sessionId);
  if (!file || codexSessionSlugFromRolloutFile(file) !== slug) notFound();
  return file;
}

function metaParentPath(slug: string, sessionId: string): string {
  if (!CODEX_ID.test(sessionId)) notFound();
  const file = getEngine('meta').getSessionFilePath?.(slug, sessionId);
  if (!file || codexSessionSlugFromRolloutFile(file) !== slug) notFound();
  return file;
}

function notificationFields(text: string): { id: string; status: SubagentStatus; summary: string } | null {
  if (!text.includes('<task-notification>')) return null;
  const field = (name: string) => new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`).exec(text)?.[1]?.trim() || '';
  const id = field('task-id');
  if (!CLAUDE_ID.test(id)) return null;
  const rawStatus = field('status').toLowerCase();
  return { id, status: rawStatus.includes('fail') || rawStatus.includes('error') ? 'failed' : 'completed', summary: field('summary').slice(0, 600) };
}

export function listSubagents(provider: SubagentProvider, slug: string, sessionId: string): SubagentRef[] {
  if (provider === 'meta') return listMuseSubagents(metaParentPath(slug, sessionId), sessionId);
  if (provider === 'codex') {
    const parentFile = codexParentPath(slug, sessionId);
    const revision = sourceRevision(parentFile);
    if (revision) {
      const cached = cachedCodexRegistry(parentFile, sessionId, revision);
      if (cached) return cached;
    }
    try { subagentShared.__cortexSubagentRegistryReadProbe?.(parentFile); } catch { /* Test observation must not alter reads. */ }
    const records = jsonl(parentFile);
    if (records === null) return [];
    const parentPath = codexSubagentSessionInfo(sessionId)?.agentPath || '/root';
    const agents = new Map<string, SubagentRef>();
    for (const record of records) {
      const payload = record.payload || record;
      const item = payload.item;
      if (payload.type === 'turn_aborted') {
        for (const agent of agents.values()) {
          if (agent.status === 'running' || agent.status === 'waiting') {
            agent.status = 'interrupted';
            agent.completedAt = record.timestamp;
          }
        }
      }
      if (item?.type === 'SubAgentActivity' && CODEX_ID.test(item.agent_thread_id || '')
        && typeof item.agent_path === 'string' && item.agent_path.startsWith(`${parentPath}/`)) {
        const id = item.agent_thread_id;
        const name = typeof item.agent_path === 'string' ? item.agent_path : id;
        const previous = agents.get(id);
        // A later parent turn reuses a finished child by sending it new work;
        // Codex records that as `interacted`, and the child runs again until
        // its next `completed`.
        const rerun = item.kind === 'interacted' && !!previous && previous.status !== 'running' && previous.status !== 'waiting';
        const ended = item.kind === 'completed' || item.kind === 'failed';
        agents.set(id, {
          id, provider, name, label: name.split('/').filter(Boolean).at(-1) || id.slice(0, 8),
          parentId: sessionId,
          status: item.kind === 'completed' ? 'completed' : item.kind === 'failed' ? 'failed' : item.kind === 'started' || item.kind === 'interacted' ? 'running' : previous?.status || 'running',
          startedAt: rerun ? record.timestamp : previous?.startedAt || record.timestamp,
          ...(ended ? { completedAt: record.timestamp } : !rerun && previous?.completedAt ? { completedAt: previous.completedAt } : {}),
          taskEncrypted: true,
          resultPreview: previous?.resultPreview,
        });
      }
      if (payload.type === 'agent_message' && typeof payload.author === 'string') {
        const content = Array.isArray(payload.content) ? payload.content.map((part: any) => part?.text || '').join('') : '';
        const match = /^Message Type: FINAL_ANSWER[\s\S]*?Payload:\s*([\s\S]*)/.exec(content);
        if (!match) continue;
        for (const agent of agents.values()) {
          if (agent.name === payload.author) agent.resultPreview = match[1].trim().slice(0, 600);
        }
      }
    }
    const result = [...agents.values()];
    if (revision && sourceRevision(parentFile) === revision) cacheCodexRegistry(parentFile, sessionId, revision, result);
    return result;
  }

  const parent = claudeParentPath(slug, sessionId);
  const dir = path.join(path.dirname(parent), sessionId, 'subagents');
  let files: string[];
  try { files = fs.readdirSync(dir).filter((name) => /^agent-[a-zA-Z0-9_-]{1,64}\.jsonl$/.test(name)); }
  catch { return []; }
  const byId = new Map<string, SubagentRef>();
  const foregroundToolIds = new Set<string>();
  for (const name of files) {
    const id = name.slice(6, -6);
    const file = path.join(dir, name);
    let meta: Record<string, any> = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, `agent-${id}.meta.json`), 'utf8')); } catch { /* Metadata is optional. */ }
    const label = typeof meta.description === 'string' && meta.description.trim() ? meta.description.trim() : id;
    byId.set(id, {
      id, provider, name: label, label,
      parentId: sessionId, status: 'running',
      ...(typeof meta.agentType === 'string' ? { agentType: meta.agentType } : {}),
      ...(typeof meta.toolUseId === 'string' ? { spawnToolUseId: meta.toolUseId } : {}),
      startedAt: fs.statSync(file).birthtime.toISOString(),
    });
    if (meta.requestShape === 'foreground' && typeof meta.toolUseId === 'string') foregroundToolIds.add(meta.toolUseId);
  }
  for (const record of jsonl(parent) || []) {
    const content = record.message?.content;
    if (record.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type !== 'tool_use' || block.name !== 'Agent') continue;
        const agent = [...byId.values()].find((candidate) => candidate.spawnToolUseId === block.id);
        if (agent && typeof block.input?.prompt === 'string') agent.task = block.input.prompt;
      }
    }
    if (record.type === 'user' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type !== 'tool_result' || !foregroundToolIds.has(block.tool_use_id)) continue;
        const agent = [...byId.values()].find((candidate) => candidate.spawnToolUseId === block.tool_use_id);
        if (!agent) continue;
        agent.status = block.is_error ? 'failed' : 'completed';
        agent.completedAt = record.timestamp;
        try {
          agent.resultPreview = readCliSession(path.join(dir, `agent-${agent.id}.jsonl`)).messages.filter((message) => message.role === 'assistant' && message.text.trim()).at(-1)?.text.slice(0, 600);
        } catch { /* The result still settles the child if its file is incomplete. */ }
      }
    }
    if (record.type !== 'user') continue;
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((part: any) => part?.text || '').join('') : '';
    const notification = notificationFields(text);
    if (!notification) continue;
    const agent = byId.get(notification.id);
    if (agent) {
      agent.status = notification.status;
      agent.completedAt = record.timestamp;
      agent.resultPreview = notification.summary;
    }
  }
  return [...byId.values()];
}

export async function readSubagentConversation(provider: SubagentProvider, slug: string, sessionId: string, agentId: string, showInheritedContext = false): Promise<Conversation> {
  if (provider === 'meta') return readMuseSubagentConversation(metaParentPath(slug, sessionId), sessionId, agentId);
  if (provider === 'codex') {
    codexParentPath(slug, sessionId);
    if (!CODEX_ID.test(agentId)) notFound();
    const info = codexSubagentSessionInfo(agentId);
    if (!info || info.parentThreadId !== sessionId) notFound();
    const conversation = getEngine('codex').readSession(slug, agentId);
    const start = conversation.messages.findIndex((message) => message.subagentEvent?.kind === 'new_task');
    return { ...conversation, messages: showInheritedContext || start < 0 ? conversation.messages : conversation.messages.slice(start) };
  }
  const parent = claudeParentPath(slug, sessionId);
  if (!CLAUDE_ID.test(agentId)) notFound();
  const file = path.join(path.dirname(parent), sessionId, 'subagents', `agent-${agentId}.jsonl`);
  if (!fs.existsSync(file)) notFound();
  return readCliSession(file);
}

export function pageSubagentConversation(conversation: Conversation, before: number | null, query: string): Conversation & { page: { totalMessages: number; nextBefore: number | null } } {
  const needle = query.trim().toLowerCase();
  const messages = needle
    ? conversation.messages.filter((message) => message.text.toLowerCase().includes(needle) || message.subagentEvent?.text.toLowerCase().includes(needle))
    : conversation.messages;
  const end = before === null ? messages.length : Math.min(before, messages.length);
  const start = Math.max(0, end - 200);
  return { ...conversation, messages: messages.slice(start, end), page: { totalMessages: messages.length, nextBefore: start || null } };
}
