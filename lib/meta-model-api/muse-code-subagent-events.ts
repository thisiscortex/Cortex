import type { SubagentRef, SubagentStatus } from '@/lib/types';

export const MUSE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type MuseItem = Record<string, any>;
export interface MuseSubagentActivity extends Record<string, unknown> {
  type: 'SubAgentActivity';
  kind: 'started' | 'completed' | 'failed' | 'interacted';
  agent_thread_id: string;
  agent_path?: string;
  child_session_id?: string;
  objective?: string;
  summary?: string;
  status: SubagentStatus;
  revision?: number;
}

function bounded(value: unknown, limit: number): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, limit) : undefined;
}

/** Legacy hosts expose only tool JSON. Never resolve or read the evidence path. */
export function museSubagentToolActivity(item: MuseItem): MuseSubagentActivity | null {
  const tool = item.tool || item.toolName;
  if (tool !== 'subagent_spawn' && tool !== 'subagent_read_result') return null;
  if (typeof item.visibleOutput !== 'string' || item.visibleOutput.length > 128_000) return null;
  let output: any;
  let args: any = {};
  try { output = JSON.parse(item.visibleOutput); } catch { return null; }
  if (!output || typeof output !== 'object' || Array.isArray(output)) return null;
  try { args = typeof item.args === 'string' ? JSON.parse(item.args) : item.args || {}; } catch { /* Optional objective. */ }
  if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
  const id = output?.subagent_id || args?.subagent_id;
  if (typeof id !== 'string' || !MUSE_UUID.test(id)) return null;
  const refs = Array.isArray(output.evidence_refs) ? output.evidence_refs : [];
  const childIds = new Set<string>();
  for (const ref of refs.slice(0, 100)) {
    if (typeof ref !== 'string') continue;
    const match = /(?:^|\/)subagent\/([0-9a-f-]{36})(?:\/|$)/i.exec(ref);
    if (match && MUSE_UUID.test(match[1])) childIds.add(match[1]);
  }
  const failed = !!output.error_kind || output.status === 'failed' || item.status === 'failed' || item.status === 'rejected';
  if (tool === 'subagent_read_result' && !failed && output.status !== 'ready' && output.status !== 'completed') return null;
  return {
    type: 'SubAgentActivity', agent_thread_id: id,
    kind: failed ? 'failed' : tool === 'subagent_spawn' ? 'started' : 'completed',
    status: failed ? 'failed' : tool === 'subagent_spawn' ? 'running' : 'completed',
    ...(bounded(output.agent_path || args.agent_path, 1024) ? { agent_path: bounded(output.agent_path || args.agent_path, 1024) } : {}),
    ...(childIds.size === 1 ? { child_session_id: [...childIds][0] } : {}),
    ...(bounded(args.objective || args.task, 8_000) ? { objective: bounded(args.objective || args.task, 8_000) } : {}),
    ...(bounded(output.summary, 600) ? { summary: bounded(output.summary, 600) } : {}),
  };
}

export function museNativeSubagentActivity(item: MuseItem): MuseSubagentActivity | null {
  if (item.kind !== 'subagent' || typeof item.subagentId !== 'string' || !MUSE_UUID.test(item.subagentId)) return null;
  const failed = item.status === 'failed' || item.status === 'rejected' || item.status === 'timedOut' || !!item.result?.errorKind;
  const interrupted = item.status === 'cancelled';
  const complete = item.status === 'completed' || item.controlStatus === 'resultReady' || item.controlStatus === 'closed';
  const status: SubagentStatus = failed ? 'failed' : interrupted ? 'interrupted' : complete ? 'completed'
    : item.status && item.status !== 'inProgress' ? 'unknown' : 'running';
  return {
    type: 'SubAgentActivity', agent_thread_id: item.subagentId,
    kind: failed || interrupted ? 'failed' : complete ? 'completed' : 'started', status,
    ...(Number.isFinite(item.revision) ? { revision: item.revision } : {}),
    ...(bounded(item.agentPath, 1024) ? { agent_path: bounded(item.agentPath, 1024) } : {}),
    ...(typeof item.childSessionId === 'string' && MUSE_UUID.test(item.childSessionId) ? { child_session_id: item.childSessionId } : {}),
    ...(bounded(item.objective, 8_000) ? { objective: bounded(item.objective, 8_000) } : {}),
    ...(bounded(item.result?.summary || item.failureReason, 600) ? { summary: bounded(item.result?.summary || item.failureReason, 600) } : {}),
  };
}

/** Deduplicates revisions and gives native items precedence over legacy tool results. */
export function createMuseSubagentTracker(nativeIds: Iterable<string> = []) {
  const native = new Set(nativeIds);
  const previous = new Map<string, MuseSubagentActivity>();
  const revisions = new Map<string, number>();
  return (item: MuseItem): MuseSubagentActivity | null => {
    const isNative = item.kind === 'subagent';
    const activity = isNative ? museNativeSubagentActivity(item) : museSubagentToolActivity(item);
    if (!activity) return null;
    const id = activity.agent_thread_id;
    if (!isNative && native.has(id)) return null;
    if (isNative) {
      native.add(id);
      if (Number.isFinite(item.revision)) {
        if ((revisions.get(id) ?? -1) >= item.revision) return null;
        revisions.set(id, item.revision);
      }
    }
    const prior = previous.get(id);
    if (!isNative && activity.kind === 'started' && prior && prior.kind !== 'started') return null;
    const merged = { ...prior, ...activity };
    // Usage-only native revisions do not change the card. Keep the revision
    // ordering guard above without appending a duplicate activity row.
    if (prior && JSON.stringify({ ...prior, revision: undefined }) === JSON.stringify({ ...merged, revision: undefined })) return null;
    previous.set(id, merged);
    return merged;
  };
}

export function museActivityToSubagent(activity: MuseSubagentActivity, timestamp?: string): SubagentRef {
  const name = activity.agent_path || activity.agent_thread_id;
  return {
    id: activity.agent_thread_id, provider: 'meta', name,
    label: name.split('/').filter(Boolean).pop() || name,
    status: activity.status,
    ...(activity.child_session_id ? { childSessionId: activity.child_session_id } : {}),
    ...(activity.objective ? { task: activity.objective } : {}),
    ...(activity.summary ? { resultPreview: activity.summary } : {}),
    ...(timestamp ? activity.kind === 'started' ? { startedAt: timestamp } : { completedAt: timestamp } : {}),
  };
}
