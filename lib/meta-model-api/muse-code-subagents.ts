import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { Conversation, SubagentRef, SubagentStatus } from '@/lib/types';
import { isMuseCodeProjection } from './muse-code-projection';
import { withMuseCodeHost } from './muse-code-host';
import { readMuseSessionHistory } from './muse-code-history';
import { museItemsToConversation } from './muse-code-items';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PARENTS = 32;
const MAX_CHILD_CACHE_CHARS = 4 * 1024 * 1024;
// Valid activity lines are < 12 KiB. Ignore oversized provider records without
// retaining/copying their ordinary text while an append is still incomplete.
const MAX_REGISTRY_LINE_CHARS = 256 * 1024;
const SUBAGENT_STATUSES = new Set<SubagentStatus>(['running', 'waiting', 'completed', 'failed', 'interrupted', 'unknown']);

interface Registry {
  identity: string;
  offset: number;
  modified: number;
  carry: string;
  discardLine: boolean;
  decoder: StringDecoder;
  cwd: string;
  agents: Map<string, SubagentRef>;
  revisions: Map<string, number>;
}
interface SubagentCaches {
  registries: Map<string, Registry>;
  children: Map<string, { expires: number; conversation: Conversation; chars: number }>;
  childReads: Map<string, Promise<Conversation>>;
  epoch: number;
}
// Next emits this module into multiple route bundles. Share caches and in-flight
// requests across those copies as well as development module reloads.
const shared = globalThis as typeof globalThis & { __cortexMuseSubagentCaches?: SubagentCaches };
const caches = shared.__cortexMuseSubagentCaches ??= {
  registries: new Map(), children: new Map(), childReads: new Map(), epoch: 0,
};
caches.epoch ??= 0;
const { registries, children, childReads } = caches;

export function clearMuseSubagentCaches(): void {
  caches.epoch += 1;
  registries.clear();
  children.clear();
  childReads.clear();
}

function missing(): never {
  throw Object.assign(new Error('Sub-agent not found.'), { status: 404 });
}

/** No Muse requests: unchanged polls inspect metadata; growing files read only their appended bytes. */
function registry(file: string, sessionId: string): Registry | null {
  if (!UUID.test(sessionId) || !isMuseCodeProjection(file)) return null;
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
    let cached = registries.get(file);
    if (!cached || cached.identity !== identity || stat.size < cached.offset
      || (stat.size === cached.offset && stat.mtimeMs !== cached.modified)) {
      cached = { identity, offset: 0, modified: 0, carry: '', discardLine: false, decoder: new StringDecoder('utf8'), cwd: '', agents: new Map(), revisions: new Map() };
    }
    // A development reload may reuse a cache created by an earlier module.
    cached.revisions ??= new Map();
    cached.discardLine ??= false;
    if (stat.size > cached.offset) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, stat.size - cached.offset));
      while (cached.offset < stat.size) {
        const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, stat.size - cached.offset), cached.offset);
        if (!count) break;
        cached.offset += count;
        let text = cached.decoder.write(buffer.subarray(0, count));
        if (cached.discardLine) {
          const end = text.indexOf('\n');
          if (end < 0) continue;
          text = text.slice(end + 1);
          cached.discardLine = false;
        }
        const lines = (cached.carry + text).split('\n');
        const tail = lines.pop() || '';
        cached.discardLine = tail.length > MAX_REGISTRY_LINE_CHARS;
        cached.carry = cached.discardLine ? '' : tail;
        for (const line of lines) if (line.length <= MAX_REGISTRY_LINE_CHARS) foldRecord(cached, line, sessionId);
      }
    }
    cached.modified = stat.mtimeMs;
    registries.delete(file);
    registries.set(file, cached);
    while (registries.size > MAX_PARENTS) registries.delete(registries.keys().next().value!);
    return cached.cwd ? cached : null;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function foldRecord(state: Registry, line: string, sessionId: string): void {
  // The projection can contain large ordinary message/tool records. They are
  // irrelevant to discovery and need not be deserialized on every append.
  if (!line.includes('session_meta') && !line.includes('SubAgentActivity') && !line.includes('turn_aborted')) return;
  let entry: Record<string, any>;
  try { entry = JSON.parse(line); } catch { return; }
  const payload = entry.payload;
  if (!payload || typeof payload !== 'object') return;
  if (entry.type === 'session_meta') {
    if (payload.originator === 'cortex-muse-code' && (payload.id || payload.session_id) === sessionId && typeof payload.cwd === 'string') state.cwd = payload.cwd;
    return;
  }
  if (payload.type === 'turn_aborted') {
    for (const agent of state.agents.values()) {
      if (agent.status === 'running' || agent.status === 'waiting') {
        agent.status = 'interrupted';
        agent.completedAt = entry.timestamp;
      }
    }
  }
  const item = payload.item;
  if (item?.type !== 'SubAgentActivity' || typeof item.agent_thread_id !== 'string' || !UUID.test(item.agent_thread_id)) return;
  const id = item.agent_thread_id as string;
  const previous = state.agents.get(id);
  const previousRevision = state.revisions.get(id);
  const revision = Number.isSafeInteger(item.revision) && item.revision >= 0 ? item.revision as number : undefined;
  if (revision !== undefined && previousRevision !== undefined && revision <= previousRevision) return;
  const terminal = previous && (previous.status === 'completed' || previous.status === 'failed' || previous.status === 'interrupted');
  const preserveTerminal = terminal && item.kind === 'started' && revision === undefined;
  if (revision !== undefined) state.revisions.set(id, revision);
  const name = typeof item.agent_path === 'string' ? item.agent_path.slice(0, 1024) : previous?.name || id;
  const status: SubagentStatus = preserveTerminal ? previous.status : SUBAGENT_STATUSES.has(item.status) ? item.status
    : item.kind === 'completed' ? 'completed' : item.kind === 'failed' ? 'failed' : item.kind === 'started' ? 'running' : previous?.status || 'running';
  const completed = status === 'completed' || status === 'failed' || status === 'interrupted';
  state.agents.set(id, {
    ...previous,
    id, provider: 'meta', name, label: name.split('/').filter(Boolean).at(-1) || id.slice(0, 8), parentId: sessionId,
    status,
    startedAt: previous?.startedAt || entry.timestamp,
    completedAt: preserveTerminal ? previous.completedAt : completed ? entry.timestamp : undefined,
    ...(typeof item.child_session_id === 'string' && UUID.test(item.child_session_id) ? { childSessionId: item.child_session_id } : {}),
    ...(typeof item.summary === 'string' ? { resultPreview: item.summary.slice(0, 600) } : {}),
    ...(typeof item.objective === 'string' ? { task: item.objective.slice(0, 8_000) } : {}),
  });
}

export function listMuseSubagents(file: string, sessionId: string): SubagentRef[] {
  // API-key Meta sessions have no Muse registry; exporting them remains valid.
  return [...(registry(file, sessionId)?.agents.values() || [])].map((agent) => ({ ...agent }));
}

export async function readMuseSubagentConversation(file: string, sessionId: string, agentId: string): Promise<Conversation> {
  if (!UUID.test(agentId)) missing();
  const parent = registry(file, sessionId);
  const agent = parent?.agents.get(agentId);
  if (!parent || !agent?.childSessionId || !UUID.test(agent.childSessionId)) missing();
  // Resolve and authorize from the parent before looking in the cache or
  // starting a host. A renderer-supplied UUID can never select another session.
  const childId = agent.childSessionId;
  const key = `${file}\0${sessionId}\0${agentId}\0${childId}\0${agent.status}\0${agent.completedAt || ''}`;
  const cached = children.get(key);
  if (cached && cached.expires > Date.now()) {
    children.delete(key);
    children.set(key, cached);
    return cached.conversation;
  }
  if (cached) children.delete(key);
  const pending = childReads.get(key);
  if (pending) return pending;
  if (childReads.size >= 32) throw Object.assign(new Error('Muse Code has too many pending transcript reads.'), { status: 503 });
  const cacheEpoch = caches.epoch;
  // The shared history reader has one 15-second budget across every page.
  // Avoid attaching a never-removed exit-promise listener on each drawer poll.
  const read = withMuseCodeHost(parent.cwd, (host) =>
    readMuseSessionHistory(host.connection, childId).then((history) => {
      // notLoaded/unknown is not proof that another host's turn has ended.
      const activeTurn = history.activeTurn ?? (history.session.status === 'running' || history.session.activeTurnId ? true
        : history.session.status === 'idle' ? false : undefined);
      return {
        ...museItemsToConversation(history.items, { sessionId: childId, cwd: parent.cwd }),
        ...(activeTurn !== undefined ? { activeTurn } : {}),
        ...(history.viewCursor ? { revision: history.viewCursor } : {}),
      };
    })).then((conversation) => {
    const chars = JSON.stringify(conversation).length;
    if (cacheEpoch === caches.epoch && chars <= MAX_CHILD_CACHE_CHARS) {
      children.set(key, { conversation, chars, expires: Date.now() + (agent.status === 'running' || agent.status === 'waiting' ? 2_000 : 30_000) });
      let size = [...children.values()].reduce((sum, entry) => sum + entry.chars, 0);
      while (children.size > 16 || size > MAX_CHILD_CACHE_CHARS) {
        const oldest = children.keys().next().value!;
        size -= children.get(oldest)!.chars;
        children.delete(oldest);
      }
    }
    return conversation;
  }).catch((error) => {
    if (error && typeof error === 'object' && 'status' in error) throw error;
    throw Object.assign(new Error('Muse Code could not read the sub-agent conversation.'), { status: 503, cause: error });
  }).finally(() => { if (childReads.get(key) === read) childReads.delete(key); });
  childReads.set(key, read);
  return read;
}
