import type { Engine } from './types';
import { installedAppConversationProjects, readInstalledAppConversation } from '@/lib/installed-apps/conversations';
import { isInstalledAppConversationSessionId } from '@/lib/installed-apps/conversation-id';

const wrapped = new WeakMap<Engine, Engine>();

export function withInstalledAppConversations(engine: Engine): Engine {
  const existing = wrapped.get(engine);
  if (existing) return existing;
  const result: Engine = {
    ...engine,
    listProjects() {
      const base = engine.listProjects().map((project) => ({ ...project, sessions: [...project.sessions] }));
      for (const virtual of installedAppConversationProjects(engine.kind)) {
        const current = base.find((project) => project.slug === virtual.slug);
        if (current) {
          const ids = new Set(current.sessions.map((session) => session.sessionId));
          current.sessions.push(...virtual.sessions.filter((session) => !ids.has(session.sessionId)));
        } else base.push({ slug: virtual.slug, label: virtual.label, sessions: virtual.sessions });
      }
      return base;
    },
    readSession(slug, sessionId, options) {
      const virtual = readInstalledAppConversation(engine.kind, slug, sessionId);
      return virtual?.conversation ?? engine.readSession(slug, sessionId, options);
    },
    getProjectDirectory(slug) {
      return installedAppConversationProjects(engine.kind).find((project) => project.slug === slug)?.cwd
        ?? engine.getProjectDirectory?.(slug) ?? null;
    },
    getSessionFilePath(slug, sessionId) {
      return readInstalledAppConversation(engine.kind, slug, sessionId)?.transcriptPath
        ?? engine.getSessionFilePath?.(slug, sessionId) ?? null;
    },
    runTurn(input) {
      if (input.sessionId && isInstalledAppConversationSessionId(input.sessionId)) {
        return Promise.reject(new Error('Installed app conversations are read-only in Cortex. Continue from the installed app.'));
      }
      return engine.runTurn(input);
    },
    deleteSession(slug, sessionId) {
      if (isInstalledAppConversationSessionId(sessionId)) return;
      return engine.deleteSession?.(slug, sessionId);
    },
  };
  wrapped.set(engine, result);
  return result;
}
