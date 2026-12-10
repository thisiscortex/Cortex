import { visibleSessionTitle } from './browser-memory';
import { isChatLockSessionProtected } from './chat-lock/filter';
import { readSessionDisplayName } from './display-names';
import { getEngine } from './engines';
import type { EngineKind } from './engines/types';
import { sanitizeSessionCompletionBody, sanitizeSessionCompletionLabel } from './session-completion-feed';

const providerNames: Record<EngineKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
  local: 'Local',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
};

export function sessionNotificationTitle(input: {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  fallbackMessage?: string;
}): string {
  if (isChatLockSessionProtected(input.provider, input.sessionId)) return providerNames[input.provider];
  const renamed = readSessionDisplayName(input.provider, input.slug, input.sessionId);
  if (renamed) return sanitizeSessionCompletionLabel(renamed);
  try {
    const project = getEngine(input.provider).listProjects().find((entry) => entry.slug === input.slug);
    const session = project?.sessions.find((entry) => entry.sessionId === input.sessionId);
    const title = session?.contactName || session?.title || session?.derivedTitle;
    if (title) return sanitizeSessionCompletionLabel(title);
  } catch {
    // Notification presentation must never affect turn cleanup.
  }
  const fallback = visibleSessionTitle(input.fallbackMessage).split(/\r?\n/, 1)[0] || '';
  return sanitizeSessionCompletionLabel(fallback) || `${providerNames[input.provider]} session`;
}

export function sessionNotificationBody(provider: EngineKind, sessionId: string, reply: unknown): string {
  if (isChatLockSessionProtected(provider, sessionId)) return '';
  return sanitizeSessionCompletionBody(reply);
}
