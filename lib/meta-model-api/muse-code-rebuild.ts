import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { META_CODEX_SESSIONS_DIR } from '@/lib/paths';
import { cwdToSlug } from '@/lib/sessions';
import { withDeadline, withMuseCodeHost } from './muse-code-host';
import { readMuseSessionHistory } from './muse-code-history';
import { museItemsToProjection } from './muse-code-items';
import { MUSE_UUID } from './muse-code-subagent-events';

const MAX_PROJECTION_BYTES = 128 * 1024 * 1024;

export function museProjectionMetadata(file: string) {
  const root = fs.realpathSync(META_CODEX_SESSIONS_DIR);
  const canonical = fs.realpathSync(file);
  if (!canonical.startsWith(`${root}${path.sep}`) || !file.endsWith('.jsonl') || !fs.lstatSync(file).isFile()) {
    throw new Error('Invalid Muse projection path.');
  }
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(16_384);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const newline = buffer.subarray(0, bytes).indexOf(10);
    if (newline < 0) throw new Error('Invalid Muse projection metadata.');
    const firstLine = buffer.subarray(0, newline).toString('utf8');
    const record = JSON.parse(firstLine);
    const meta = record?.payload;
    if (record.type !== 'session_meta' || meta?.originator !== 'cortex-muse-code' || !MUSE_UUID.test(meta.id) || typeof meta.cwd !== 'string' || !path.isAbsolute(meta.cwd)) {
      throw new Error('Invalid Muse projection metadata.');
    }
    return { firstLine, record, sessionId: meta.id as string, cwd: meta.cwd as string };
  } finally { fs.closeSync(fd); }
}

/** A tiny cross-process guard shared by turns and the one-off repair tool. */
export function claimMuseProjection(file: string): () => void {
  museProjectionMetadata(file);
  const lock = `${file}.writer`;
  const token = `${process.pid}:${crypto.randomUUID()}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lock, token, { flag: 'wx', mode: 0o600 });
      return () => { try { if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock); } catch { /* Already released. */ } };
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      const stat = fs.lstatSync(lock);
      if (!stat.isFile() || stat.size > 100) throw new Error('Invalid Muse projection writer guard.');
      const owner = Number(fs.readFileSync(lock, 'utf8').split(':')[0]);
      let alive = true;
      if (Number.isInteger(owner) && owner > 0) {
        try { process.kill(owner, 0); } catch (failure: any) { alive = failure?.code !== 'ESRCH'; }
      }
      if (alive) throw Object.assign(new Error('This Muse projection is in use.'), { status: 409, code: 'muse_session_busy' });
      if (fs.lstatSync(lock).ino === stat.ino) fs.unlinkSync(lock);
    }
  }
  throw Object.assign(new Error('This Muse projection is in use.'), { status: 409, code: 'muse_session_busy' });
}

/** Replaces only a complete idle read, preserving old bytes on every failure. */
export async function rebuildMuseProjectionFile(file: string, options: { ownsWriter?: boolean; knownStopped?: boolean } = {}): Promise<void> {
  const meta = museProjectionMetadata(file);
  const release = options.ownsWriter ? () => {} : claimMuseProjection(file);
  let temporary: string | undefined;
  try {
    const before = fs.statSync(file);
    if (before.size > MAX_PROJECTION_BYTES) throw new Error('Muse projection exceeds the repair limit.');
    const history = await withMuseCodeHost(meta.cwd, async (host) => {
      const value = await readMuseSessionHistory(host.connection, meta.sessionId, { includeContext: true });
      if (value.session.status === 'running' || value.session.activeTurnId || (!options.knownStopped && (value.activeTurn === true || (value.session.status !== 'idle' && !(value.session.status === 'notLoaded' && value.activeTurn === false))))) throw Object.assign(new Error('Muse is still running this session; retry repair after it finishes.'), { code: 'muse_session_busy' });
      if (typeof value.session.workspaceRoot !== 'string' || fs.realpathSync(value.session.workspaceRoot) !== fs.realpathSync(meta.cwd)) throw new Error('Muse returned a different workspace.');
      return value;
    });
    const old = fs.readFileSync(file, 'utf8');
    // An empty/provider-elided read must never erase a visible conversation.
    if (!history.items.length && old.split('\n').some((line) => line.includes('"response_item"'))) throw new Error('Muse returned empty history; the existing projection was preserved.');
    const attribution = originalModelAttribution(old);
    // Usage is per completion/turn; session.modelId is only the current setting.
    // The already-requested repair tail can correct old guessed attribution.
    for (const [turnId, model] of history.modelByTurn) attribution.modelByTurn.set(turnId, model);
    const records = museItemsToProjection(history.items, { ...attribution, timestamp: meta.record.timestamp });
    let contextRecord: any;
    let previousTerminal: any;
    for (const line of old.split('\n')) { try { const row = JSON.parse(line); if (row.type === 'event_msg' && row.payload?.type === 'task_started') previousTerminal = undefined;
      if (row.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(row.payload?.type)) previousTerminal = row.payload; } catch { /* Truncated tail. */ } }
    if (Number.isFinite(history.contextUsage?.usedTokens)) contextRecord = { timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'token_count', info: {
      last_token_usage: { total_tokens: history.contextUsage!.usedTokens },
      ...(Number.isFinite(history.contextUsage?.windowTokens) ? { model_context_window: history.contextUsage!.windowTokens } : {}),
    } } };
    else for (const line of old.split('\n')) { try { const row = JSON.parse(line); if (row.type === 'event_msg' && row.payload?.type === 'token_count') contextRecord = row; } catch { /* A truncated final line is repairable. */ } }
    if (contextRecord) records.push(contextRecord);
    records.push({ timestamp: history.session.updatedAt || new Date().toISOString(), type: 'event_msg', payload: history.terminal ? { type: history.terminal.terminal === 'completed' ? 'task_complete' : 'turn_aborted', turn_id: history.terminal.turnId } : previousTerminal || { type: 'turn_aborted' } });
    temporary = `${file}.${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeSync(fd, `${meta.firstLine}\n`);
      for (const record of records) fs.writeSync(fd, `${JSON.stringify(record)}\n`);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    await withMuseCodeHost(meta.cwd, async (host) => {
      const check: any = await withDeadline(host.connection.request('session/read', { sessionId: meta.sessionId, excludeItems: true }), 5_000);
      if (check.session?.sessionId !== meta.sessionId || check.session?.status === 'running' || check.session?.activeTurnId || (history.viewCursor && check.viewCursor !== history.viewCursor)) throw new Error('Muse history changed during repair; the existing projection was preserved.');
    });
    const after = fs.statSync(file);
    if (before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('Muse projection changed during repair; retry after the turn finishes.');
    fs.renameSync(temporary, file);
    temporary = undefined;
  } finally {
    if (temporary) { try { fs.unlinkSync(temporary); } catch { /* Preserve the original error. */ } }
    release();
  }
}

export async function rebuildMuseProjection(slug: string, sessionId: string): Promise<void> {
  if (!MUSE_UUID.test(sessionId)) throw new Error('Invalid Muse session id.');
  const { metaEngine } = await import('@/lib/engines/meta');
  const file = metaEngine.getSessionFilePath?.(slug, sessionId);
  if (!file) throw Object.assign(new Error('Muse projection not found.'), { status: 404 });
  const meta = museProjectionMetadata(file);
  if (meta.sessionId !== sessionId || cwdToSlug(meta.cwd) !== slug) throw Object.assign(new Error('Muse projection not found.'), { status: 404 });
  await rebuildMuseProjectionFile(file);
}

/** Legacy projections bind models through task_started; new rows carry ids. */
function originalModelAttribution(source: string) {
  const modelByTurn = new Map<string, string | null>();
  const modelByItem = new Map<string, string>();
  let currentTurn: string | undefined;
  for (const line of source.split('\n')) {
    let row: any;
    try { row = JSON.parse(line); } catch { continue; }
    const payload = row?.payload;
    if (!payload || typeof payload !== 'object') continue;
    if (row.type === 'event_msg' && payload.type === 'task_started') currentTurn = typeof payload.turn_id === 'string' ? payload.turn_id : undefined;
    const turnId = typeof payload.turn_id === 'string' ? payload.turn_id : currentTurn;
    const model = typeof payload.model === 'string' && payload.model && !payload.cortex_model_unknown ? payload.model : undefined;
    if (model) {
      if (typeof payload.item_id === 'string') modelByItem.set(payload.item_id, model);
      if (turnId) {
        const prior = modelByTurn.get(turnId);
        modelByTurn.set(turnId, prior === undefined || prior === model ? model : null);
      }
    }
    if (row.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(payload.type)) currentTurn = undefined;
  }
  return { modelByTurn, modelByItem };
}
