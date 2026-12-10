import type { Source } from '../ChatView';
import { providerLabel } from './providerInfo';
import type { OpenChatBase, Provider } from './types';

/** Sidebar key shared by project rows, pinned rows, and the open chat view. */
export function sessionRowKey(provider: Provider, source: Source, slug: string, sessionId: string): string {
  return `${provider}:${source}:${slug}:${sessionId}`;
}

/** The `openChat` payload for a persisted local session row. */
export function sessionRowChatBase(input: {
  provider: Provider;
  source: Source;
  slug: string;
  sessionId: string;
  title: string;
  readOnly: boolean;
  reload?: boolean;
}): OpenChatBase {
  const url = `/api/session/${input.slug}/${input.sessionId}?provider=${input.provider}`;
  return {
    title: input.title,
    meta: input.provider === 'claude' ? input.sessionId : `${providerLabel(input.provider)} · ${input.sessionId}`,
    source: input.source,
    url,
    reload: input.reload,
    sendUrl: input.readOnly ? undefined : url,
  };
}

/** Reveal a session's transcript file in the OS file manager (Electron only, best-effort). */
export async function revealSessionFile(provider: Provider, slug: string, sessionId: string): Promise<void> {
  try {
    const res = await fetch(`/api/session/${slug}/${sessionId}?provider=${provider}&filePath=1`);
    const data = await res.json();
    if (data.filePath) window.claudeSessions?.showItemInFolder?.(data.filePath);
  } catch {
    // Best-effort — nothing to reveal if the lookup fails.
  }
}
