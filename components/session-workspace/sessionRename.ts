import { announceSessionForkRename } from '../session-fork/useSessionForkInfo';

export interface SessionRenameRequestEvent {
  type: 'session_rename_request';
  id: string;
  name: string;
}

export function isSessionRenameRequestEvent(value: unknown): value is SessionRenameRequestEvent {
  const event = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  return !!event && event.type === 'session_rename_request'
    && typeof event.id === 'string' && !!event.id
    && typeof event.name === 'string' && event.name.length <= 120
    && !/[\u0000-\u001f\u007f]/.test(event.name);
}

/** The server applied the agent's queued rename after its turn ended. */
export interface SessionRenameAppliedEvent {
  type: 'session_rename_applied';
  provider: string;
  slug: string;
  sessionId: string;
  name: string;
  title: string | null;
  derivedTitle: string | null;
  refreshed: boolean;
}

/** The server could not apply the agent's queued rename. */
export interface SessionRenameFailedEvent {
  type: 'session_rename_failed';
  name: string;
  error: string;
}

export function isSessionRenameAppliedEvent(value: unknown): value is SessionRenameAppliedEvent {
  const event = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  return !!event && event.type === 'session_rename_applied'
    && typeof event.provider === 'string' && typeof event.slug === 'string' && typeof event.sessionId === 'string'
    && typeof event.name === 'string';
}

export function isSessionRenameFailedEvent(value: unknown): value is SessionRenameFailedEvent {
  const event = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  return !!event && event.type === 'session_rename_failed' && typeof event.error === 'string';
}

export type SessionNameChangedHandler = (
  key: string,
  slug: string,
  sessionId: string,
  title: string,
  derivedTitle: string,
  saved?: boolean,
) => void;

export interface SessionRenameRequest {
  provider: string;
  key: string;
  slug: string;
  sessionId: string;
  /** Title shown now; restored if the save fails. */
  previousTitle: string;
  derivedTitle: string;
  /** Empty resets to the derived title. */
  name: string;
  onNameChanged: SessionNameChangedHandler;
  onCatalogRefreshNeeded?: () => void;
}

/**
 * Optimistically shows `name`, persists it through the name route and
 * reconciles with the stored title; reverts and alerts on failure.
 */
export async function requestSessionRename(request: SessionRenameRequest): Promise<void> {
  const { provider, key, slug, sessionId, previousTitle, derivedTitle, name, onNameChanged, onCatalogRefreshNeeded } = request;
  const optimistic = name || derivedTitle;
  if (name && optimistic === previousTitle) return;
  onNameChanged(key, slug, sessionId, optimistic, derivedTitle);
  try {
    const response = await fetch(`/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/name`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, name }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Could not rename the session.');
    announceSessionForkRename(provider, sessionId, !!name);
    onNameChanged(key, slug, sessionId, body.title || optimistic, body.derivedTitle || derivedTitle, true);
    if (body.refreshed === false) onCatalogRefreshNeeded?.();
  } catch (error) {
    onNameChanged(key, slug, sessionId, previousTitle, derivedTitle);
    window.alert(error instanceof Error ? error.message : 'Could not rename the session.');
  }
}
