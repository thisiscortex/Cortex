import type { Engine } from '@/lib/engines/types';
import { ChatLockError, chatLockForTarget, readChatLockConversation, withMaterializedChatLock } from './service';

const wrappers = new WeakMap<Engine, Engine>();

export function withChatLock(engine: Engine): Engine {
  const existing = wrappers.get(engine);
  if (existing) return existing;
  const wrapped: Engine = {
    ...engine,
    listProjects() {
      return engine.listProjects().flatMap((project) => {
        const sessions = project.sessions.filter((session) => !chatLockForTarget({
          provider: engine.kind,
          slug: project.slug,
          sessionId: session.sessionId,
        }));
        return sessions.length ? [{ ...project, sessions }] : [];
      });
    },
    readSession(slug, sessionId, options) {
      const conversation = readChatLockConversation({ provider: engine.kind, slug, sessionId });
      return conversation ?? engine.readSession(slug, sessionId, options);
    },
    runTurn(input) {
      if (!input.sessionId || !input.slug) return engine.runTurn(input);
      return withMaterializedChatLock(
        { provider: engine.kind, slug: input.slug, sessionId: input.sessionId },
        // A locked chat's process must not outlive the turn with its history in memory.
        () => engine.runTurn(chatLockForTarget({ provider: engine.kind, slug: input.slug!, sessionId: input.sessionId! }) ? { ...input, holdProcess: false } : input),
      );
    },
    ...(engine.compactContext ? {
      compactContext(input) {
        return withMaterializedChatLock(
          { provider: engine.kind, slug: input.slug, sessionId: input.sessionId },
          () => engine.compactContext!(input),
        );
      },
    } : {}),
    ...(engine.getSessionFilePath ? {
      getSessionFilePath(slug, sessionId) {
        return chatLockForTarget({ provider: engine.kind, slug, sessionId }) ? null : engine.getSessionFilePath!(slug, sessionId);
      },
    } : {}),
    ...(engine.getSessionExportFilePath ? {
      getSessionExportFilePath(slug, sessionId) {
        return chatLockForTarget({ provider: engine.kind, slug, sessionId }) ? null : engine.getSessionExportFilePath!(slug, sessionId);
      },
    } : {}),
    ...(engine.getSessionArtifactPaths ? {
      getSessionArtifactPaths(slug, sessionId) {
        return chatLockForTarget({ provider: engine.kind, slug, sessionId }) ? [] : engine.getSessionArtifactPaths!(slug, sessionId);
      },
    } : {}),
    ...(engine.deleteSession ? {
      deleteSession(slug, sessionId) {
        if (chatLockForTarget({ provider: engine.kind, slug, sessionId })) {
          throw new ChatLockError('chat_locked', 423, 'Unlock and remove the lock before deleting this conversation.');
        }
        return engine.deleteSession!(slug, sessionId);
      },
    } : {}),
  };
  wrappers.set(engine, wrapped);
  return wrapped;
}
