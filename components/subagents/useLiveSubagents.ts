import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { ChatMessage, SubagentRef } from '@/lib/types';
import type { SubagentProvider } from '@/lib/subagent-support';
import { liveTurnTailSnapshot, subscribeLiveTurnTail } from '@/lib/live-turn-tail';

/**
 * Sub-agents seen in the active turn's live stream. The registry needs a
 * session id, which a new session only gets once its first turn ends, so the
 * live lifecycle events are what show children working during that turn.
 */
export function liveSubagentsFromMessages(messages: readonly ChatMessage[], provider: SubagentProvider): SubagentRef[] {
  const agents = new Map<string, SubagentRef>();
  for (const message of messages) {
    const event = message.subagentEvent;
    if (!event?.agentId || !['spawned', 'completed', 'failed'].includes(event.kind)) continue;
    const name = event.text.split(' · ')[0] || event.agentId;
    const previous = agents.get(event.agentId);
    const ended = event.kind !== 'spawned';
    const at = message.timestamp === undefined ? undefined : new Date(message.timestamp).toISOString();
    agents.set(event.agentId, {
      id: event.agentId,
      provider,
      name,
      label: name.split('/').filter(Boolean).at(-1) || name,
      status: ended ? (event.kind as 'completed' | 'failed') : 'running',
      startedAt: !ended && previous?.status !== 'running' ? at : previous?.startedAt,
      ...(ended && at ? { completedAt: at } : {}),
      taskEncrypted: true,
    });
  }
  return [...agents.values()];
}

export function useLiveSubagents(conversationKey: string | null, provider: SubagentProvider | null, active: boolean): SubagentRef[] {
  const subscribe = useCallback(
    (listener: () => void) => subscribeLiveTurnTail(conversationKey, listener),
    [conversationKey],
  );
  const getSnapshot = useCallback(() => liveTurnTailSnapshot(conversationKey), [conversationKey]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => liveTurnTailSnapshot(null));
  return useMemo(
    () => (provider && active ? liveSubagentsFromMessages(snapshot.messages, provider) : []),
    [snapshot, provider, active],
  );
}

/**
 * Registry rows carry the persisted detail, but its poll trails the stream, so
 * a child the live turn reports running stays running. Live-only children
 * (not yet persisted or discoverable) are appended.
 */
export function mergeSubagents(registry: readonly SubagentRef[], live: readonly SubagentRef[]): SubagentRef[] {
  if (!live.length) return registry as SubagentRef[];
  const liveById = new Map(live.map((agent) => [agent.id, agent]));
  const merged = registry.map((agent) => {
    const current = liveById.get(agent.id);
    liveById.delete(agent.id);
    if (current?.status !== 'running' || agent.status === 'running' || agent.status === 'waiting') return agent;
    const { completedAt: _completedAt, ...rest } = agent;
    return { ...rest, status: 'running' as const, startedAt: current.startedAt ?? agent.startedAt };
  });
  return [...merged, ...liveById.values()];
}
