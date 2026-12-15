import type { MuseHostLease } from './muse-code-pool';
import { withDeadline } from './muse-code-pool';
import { MUSE_UUID, type MuseItem } from './muse-code-subagent-events';

const MAX_ITEMS = 100_000;
const MAX_BYTES = 64 * 1024 * 1024;
const READ_TIMEOUT_MS = 15_000;
interface ReadSession { sessionId: string; status?: string; activeTurnId?: string | null; workspaceRoot?: string | null; modelId?: string | null; updatedAt?: string; }

/** Read-only MSP history; never resumes a child or acquires its writer lease. */
export async function readMuseSessionHistory(connection: MuseHostLease['connection'], sessionId: string, options: { includeContext?: boolean } = {}) {
  if (!MUSE_UUID.test(sessionId)) throw new Error('Invalid Muse session id.');
  const started = Date.now();
  const request = (method: string, params: Record<string, unknown>) => {
    const remaining = READ_TIMEOUT_MS - (Date.now() - started);
    if (remaining <= 0) throw new Error('Muse history read timed out.');
    return withDeadline(connection.request(method, params), remaining);
  };
  const read = await request('session/read', { sessionId, excludeItems: false }) as { session?: ReadSession; history?: any; viewCursor?: string };
  if (read.session?.sessionId !== sessionId) throw new Error('Muse returned a different session.');
  const history = read.history;
  const snapshot = history?.snapshot?.state;
  let contextUsage: { usedTokens: number; windowTokens?: number } | undefined = snapshot?.contextUsage;
  let terminal: { terminal: string; turnId?: string } | undefined;
  let activeTurn: boolean | undefined;
  const modelByTurn = new Map<string, string | null>();
  const observeModel = (params: any) => {
    if (typeof params?.turnId !== 'string' || typeof params?.modelId !== 'string' || !params.modelId) return;
    const previous = modelByTurn.get(params.turnId);
    modelByTurn.set(params.turnId, previous === undefined || previous === params.modelId ? params.modelId : null);
  };
  let items: MuseItem[];
  if (history?.mode === 'inline' && Array.isArray(history.items)) items = history.items;
  else if (history?.mode === 'snapshot' && history.snapshot?.schemaVersion === 1 && Array.isArray(snapshot?.items)) items = snapshot.items;
  else {
    // Anchored snapshots may omit pre-compaction history. Page from genesis,
    // fold revisions in place, and refuse partial results or cursor loops.
    const byId = new Map<string, MuseItem>();
    let cursor: string | undefined;
    let pages = 0;
    let bytes = 0;
    const seen = new Set<string>();
    do {
      if (++pages > 1000) throw new Error('Muse history exceeds the repair page limit.');
      const page = await request('view/page', { sessionId, direction: 'forward', limit: 1000, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(page.events) || (page.nextCursor !== null && typeof page.nextCursor !== 'string')) throw new Error('Muse returned incomplete history.');
      bytes += Buffer.byteLength(JSON.stringify(page.events), 'utf8');
      if (bytes > MAX_BYTES) throw new Error('Muse history exceeds the read limit.');
      for (const event of page.events) {
        const params = event.params as any;
        if (params?.sessionId !== sessionId) throw new Error('Muse history contains a different session.');
        const item = params.item;
        if (item && typeof item.itemId === 'string') {
          const prior = byId.get(item.itemId);
          if (!prior || !Number.isFinite(item.revision) || item.revision > (prior.revision ?? -1)) byId.set(item.itemId, item);
          if (byId.size > MAX_ITEMS) throw new Error('Muse history exceeds the item limit.');
        }
        if (event.method === 'session/tokenUsage') observeModel(event.params);
        if (event.method === 'session/contextUsage') contextUsage = params;
        if (event.method === 'turn/started') { activeTurn = true; terminal = undefined; }
        if (event.method === 'turn/completed') { activeTurn = false; terminal = params; }
      }
      if (page.nextCursor === null) break;
      if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error('Muse history cursor did not advance.');
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (true);
    items = [...byId.values()];
  }
  if (items.length > MAX_ITEMS || Buffer.byteLength(JSON.stringify(items), 'utf8') > MAX_BYTES) throw new Error('Muse history exceeds the read limit.');
  if (items.some((item) => item.truncated && (item.kind === 'agentMessage' || item.kind === 'userMessage' || item.kind === 'reasoning'))) {
    throw new Error('Muse returned truncated message history; the existing projection was preserved.');
  }
  // Context is not part of an inline history. Only repair asks for this extra
  // bounded tail read; ordinary child drawer reads pay for one session/read.
  if (options.includeContext) {
    const page = await request('view/page', { sessionId, direction: 'backward', limit: 1000 });
    if (Array.isArray(page.events)) {
      for (const event of page.events) {
        if (event.method === 'session/tokenUsage') observeModel(event.params);
        if (event.method === 'session/contextUsage') contextUsage = event.params as any;
        if (event.method === 'turn/started') { activeTurn = true; terminal = undefined; }
        if (event.method === 'turn/completed') { activeTurn = false; terminal = event.params as any; }
      }
    }
  }
  return { session: read.session, items, contextUsage, terminal, activeTurn, modelByTurn, viewCursor: read.viewCursor };
}

/** A resumed snapshot can still name a cancelled turn. Require native evidence
 * for that exact turn before accepting a stale busy flag. Never interrupt it. */
export async function resumedMuseTurnEnded(
  connection: MuseHostLease['connection'], sessionId: string, activeTurnId: unknown,
): Promise<boolean> {
  try {
    const page = await withDeadline(connection.request('view/page', {
      sessionId, direction: 'backward', limit: 100,
    }), 5_000);
    if (!Array.isArray(page.events)) return false;
    const last = page.events.findLast((event: any) => event.method === 'turn/started' || event.method === 'turn/completed');
    const ended = last?.params;
    if (last?.method !== 'turn/completed' || ended?.sessionId !== sessionId
      || !MUSE_UUID.test(ended.turnId) || (activeTurnId && ended.turnId !== activeTurnId)) return false;
    const { session } = await withDeadline(connection.request('session/read', {
      sessionId, excludeItems: true,
    }), 5_000) as { session?: ReadSession };
    if (session?.sessionId !== sessionId) return false;
    if (session.activeTurnId) return session.activeTurnId === ended.turnId && activeTurnId === ended.turnId;
    return session.status === 'idle';
  } catch { return false; }
}
