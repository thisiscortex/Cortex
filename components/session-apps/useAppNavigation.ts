'use client';

// Moving a session's toolbar between apps: to another app's latest session
// (asking first when that would leave the app on screen), or to a new app. A new
// app never takes over a session that already works on one.

import { useCallback, useState } from 'react';
import type { MiniAppChat, MiniAppSummary } from '../cortex-builder/mini-app/useMiniApps';
import { miniAppFolderName, newMiniAppBase, newMiniAppPrompt, newMiniAppRuntimeLine, type NewMiniAppRuntime } from './newMiniAppPrompt';
import type { useAppCatalog } from './useAppCatalog';

export interface SessionAppsHost {
  /** Opens an existing chat. */
  resumeChat: (chat: MiniAppChat) => void;
  /** Starts a new chat in a folder, optionally with a first message. */
  openChat: (path: string, title: string, firstMessage?: string) => void;
  /** Sends a turn in this session; null while it cannot take one. */
  send: ((text: string) => void) | null;
  /** The provider session on screen, if it has one yet. */
  sessionId: string | null;
  /** A session was deleted along with its app. */
  sessionDeleted: (session: { provider: string; slug: string; sessionId: string }) => void;
}

/**
 * Where a new app comes from: this conversation (a session without an app), a
 * new Builder project with its own chat, or, without Builder, a new chat that
 * writes into a new folder.
 */
export type NewAppMode = 'conversation' | 'project' | 'session';

/** An app to move to; `resolve` finds its latest chat when the catalog does not. */
export type AppDestination = Pick<MiniAppSummary, 'key' | 'name' | 'path'> & { resolve?: () => Promise<MiniAppChat | null> };

export type AppDialog = { kind: 'switch'; app: AppDestination } | { kind: 'create' } | null;

export function useAppNavigation({ catalog, host, currentName, mode, cwd }: {
  catalog: ReturnType<typeof useAppCatalog>;
  host: SessionAppsHost;
  /** The mini app this session works on, if any. */
  currentName: string | null;
  mode: NewAppMode;
  cwd: string | undefined;
}) {
  const [dialog, setDialog] = useState<AppDialog>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const close = useCallback(() => { setDialog(null); setFailed(false); }, []);

  const goTo = async (app: AppDestination) => {
    setBusy(true);
    const chat = await (app.resolve ? app.resolve() : catalog.resolveChat(app.key));
    setBusy(false);
    close();
    // An app whose latest chat is the one on screen (this session moved on to
    // another app) gets a fresh chat in its folder.
    if (chat && chat.sessionId !== host.sessionId) host.resumeChat(chat);
    else host.openChat(app.path, app.name);
  };

  const select = (app: AppDestination) => {
    setFailed(false);
    if (currentName) setDialog({ kind: 'switch', app });
    else void goTo(app);
  };

  /** `suffix` is the one the dialog showed in the folder name. */
  const create = async (idea: string, suffix: string, runtime: NewMiniAppRuntime = 'web') => {
    setFailed(false);
    if (mode === 'project') {
      setBusy(true);
      const result = await catalog.createProject('blank', idea.trim());
      setBusy(false);
      if (!result) { setFailed(true); return; }
      close();
      const native = newMiniAppRuntimeLine(runtime);
      host.openChat(result.source.path, result.source.name, native && result.prompt ? `${result.prompt}\n\n${native}` : result.prompt);
      return;
    }
    const fromConversation = mode === 'conversation';
    const prompt = newMiniAppPrompt({ idea, folder: miniAppFolderName(idea, suffix), fromConversation, runtime });
    if (fromConversation) {
      if (!host.send) return;
      host.send(prompt);
    } else if (cwd) {
      host.openChat(newMiniAppBase(cwd), idea.trim().slice(0, 60), prompt);
    }
    close();
  };

  return { dialog, busy, failed, select, goTo, askCreate: () => { setFailed(false); setDialog({ kind: 'create' }); }, create, close };
}
