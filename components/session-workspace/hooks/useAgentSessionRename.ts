import { useMemo, useRef } from 'react';
import { announceSessionForkRename } from '../../session-fork/useSessionForkInfo';
import {
  isSessionRenameAppliedEvent,
  isSessionRenameFailedEvent,
  isSessionRenameRequestEvent,
  type SessionRenameRequestEvent,
} from '../sessionRename';

export interface AgentRenameTarget {
  provider: string;
  slug: string;
  sessionId: string;
  /** Catalog row key of the session. */
  key: string;
  /** Title shown before the rename, used as the derived title. */
  title: string;
}

export interface AgentSessionRenameDeps {
  /** Current provider tab; catalog updates only apply to it. */
  providerRef: { readonly current: string };
  onNameChanged: (key: string, slug: string, sessionId: string, title: string, derivedTitle: string, saved?: boolean) => void;
  retryProjects: () => void;
}

/**
 * Renderer half of the agent's `session_rename` on its own chat.
 *
 * The server queues the rename and applies it when the turn ends. This hook
 * shows the requested title as soon as the request event arrives, then
 * confirms it (or reverts via a catalog reload) from the server's outcome.
 */
export function useAgentSessionRename(depsRef: { readonly current: AgentSessionRenameDeps | null }) {
  const requestRef = useRef<SessionRenameRequestEvent | null>(null);
  const targetRef = useRef<AgentRenameTarget | null>(null);

  // Dependencies are read through `depsRef` at call time, so the coordinator
  // can wire callbacks declared after this hook and the API stays stable.
  return useMemo(() => {
    const showRequested = (target: AgentRenameTarget, event: SessionRenameRequestEvent) => {
      const deps = depsRef.current;
      // A reset has no title to show until the server derives one.
      if (!deps || !event.name || deps.providerRef.current !== target.provider) return;
      deps.onNameChanged(target.key, target.slug, target.sessionId, event.name, target.title, true);
    };

    /** Forget a previous turn's request. */
    const reset = () => {
      requestRef.current = null;
      targetRef.current = null;
    };

    /** Learn the session once a draft's provider id is known. */
    const identify = (target: AgentRenameTarget) => {
      targetRef.current = target;
      if (requestRef.current) showRequested(target, requestRef.current);
    };

    /**
     * Handle a stream event; true when it was a rename event. `target` is the
     * session when the caller already knows it (an existing chat).
     */
    const handleStreamEvent = (msg: unknown, target?: AgentRenameTarget | null): boolean => {
      if (target) targetRef.current = target;
      if (isSessionRenameRequestEvent(msg)) {
        requestRef.current = msg;
        if (targetRef.current) showRequested(targetRef.current, msg);
        return true;
      }
      const deps = depsRef.current;
      if (isSessionRenameAppliedEvent(msg)) {
        const fallback = targetRef.current;
        requestRef.current = null;
        announceSessionForkRename(msg.provider, msg.sessionId, !!msg.name);
        if (deps && deps.providerRef.current === msg.provider) {
          const key = fallback?.sessionId === msg.sessionId ? fallback.key : `${msg.provider}:local:${msg.slug}:${msg.sessionId}`;
          const derived = msg.derivedTitle || fallback?.title || msg.name;
          deps.onNameChanged(key, msg.slug, msg.sessionId, msg.title || msg.name || derived, derived, true);
          if (!msg.refreshed) deps.retryProjects();
        }
        return true;
      }
      if (isSessionRenameFailedEvent(msg)) {
        requestRef.current = null;
        // The optimistic title was never stored; reload the catalog's real one.
        deps?.retryProjects();
        const target = msg.name ? `Could not rename this chat to “${msg.name}”.` : 'Could not rename this chat.';
        window.alert(msg.error ? `${target}\n\n${msg.error}` : target);
        return true;
      }
      return false;
    };

    return { reset, identify, handleStreamEvent };
  }, [depsRef]);
}
