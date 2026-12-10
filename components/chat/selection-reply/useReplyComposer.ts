import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { MAX_STAGED_REPLIES, parseReplyPrefix, type ReplyPart } from '@/lib/selection-reply-format';
export interface StagedReply extends ReplyPart {
  id: string;
}
export interface ReplyComposerApi {
  disabledReason: string | null;
  prefill?: (text: string) => void;
  submitText: (text: string) => Promise<void>;
  stage: (reply: ReplyPart) => Promise<void>;
}
let revision = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => revision;
function refresh() {
  revision++;
  for (const listener of listeners) listener();
}
const reservedBySession = new Map<string, number>();
const sendingSessions = new Set<string>();
const stagedBySession = new Map<string, StagedReply[]>();
export function useReplyComposer(input: {
  sessionKey: string;
  mode: 'send' | 'steer';
  disabledReason: string | null;
  unavailableMessage: string;
  limitMessage: string;
  send: (text: string) => Promise<void>;
  onSendStart?: () => void;
  prefill?: (text: string) => void;
  publish?: (api: ReplyComposerApi | null) => void;
}) {
  const latest = useRef(input);
  latest.current = input;
  useSyncExternalStore(subscribe, snapshot, () => 0);
  const busy = sendingSessions.has(`${input.sessionKey}:${input.mode}`);
  const staged = stagedBySession.get(input.sessionKey) ?? [];
  const submitText = useCallback(async (text: string) => {
    const current = latest.current;
    if (current.disabledReason || sendingSessions.has(`${current.sessionKey}:${current.mode}`))
      throw new Error(current.disabledReason || current.unavailableMessage);
    sendingSessions.add(`${current.sessionKey}:${current.mode}`);
    refresh();
    try {
      current.onSendStart?.();
      await current.send(text);
    } finally {
      sendingSessions.delete(`${current.sessionKey}:${current.mode}`);
      refresh();
    }
  }, []);
  const stage = useCallback(async (reply: ReplyPart) => {
    const current = latest.current;
    if (current.disabledReason || sendingSessions.has(`${current.sessionKey}:${current.mode}`))
      throw new Error(current.disabledReason || current.unavailableMessage);
    const entries = stagedBySession.get(current.sessionKey) ?? [];
    if (entries.length + (reservedBySession.get(current.sessionKey) ?? 0) >= MAX_STAGED_REPLIES)
      throw new Error(current.limitMessage);
    stagedBySession.set(current.sessionKey, [...entries, { ...reply, id: crypto.randomUUID() }]);
    refresh();
  }, []);
  const hydrate = useCallback((text: string) => {
    const parsed = parseReplyPrefix(text);
    if (!parsed.replies.length) return text;
    stagedBySession.set(
      latest.current.sessionKey,
      parsed.replies.map((reply) => ({ ...reply, id: crypto.randomUUID() })),
    );
    refresh();
    return parsed.rest;
  }, []);
  const api = useMemo<ReplyComposerApi>(
    () => ({
      disabledReason: busy ? input.unavailableMessage : input.disabledReason,
      submitText,
      prefill: (text: string) => latest.current.prefill?.(text),
      stage,
    }),
    [busy, input.disabledReason, input.unavailableMessage, submitText, stage],
  );
  useEffect(() => {
    input.publish?.(api);
    return () => input.publish?.(null);
  }, [input.publish, api]);
  const remove = (id: string) => {
    stagedBySession.set(
      input.sessionKey,
      staged.filter((reply) => reply.id !== id),
    );
    refresh();
  };
  const take = () => {
    const entries = stagedBySession.get(input.sessionKey) ?? [];
    if (!entries.length) return entries;
    reservedBySession.set(
      input.sessionKey,
      (reservedBySession.get(input.sessionKey) ?? 0) + entries.length,
    );
    stagedBySession.delete(input.sessionKey);
    refresh();
    return entries;
  };
  const release = (sessionKey: string, count: number) => {
    const remaining = (reservedBySession.get(sessionKey) ?? 0) - count;
    if (remaining > 0) reservedBySession.set(sessionKey, remaining);
    else reservedBySession.delete(sessionKey);
  };
  const restore = (sessionKey: string, entries: StagedReply[]) => {
    release(sessionKey, entries.length);
    stagedBySession.set(sessionKey, [...entries, ...(stagedBySession.get(sessionKey) ?? [])]);
    refresh();
  };
  return { busy, staged, remove, take, restore, release, hydrate };
}
