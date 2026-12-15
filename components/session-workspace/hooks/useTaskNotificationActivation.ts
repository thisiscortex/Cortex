'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { cliSourceForProvider, providerLabel } from '../providerInfo';
import type { OpenChat } from '../types';
import type { TaskNotificationSidebarRevealRequest } from './useRequestedSessionReveal';
import { isInstalledAppConversationSessionId } from '@/lib/installed-apps/conversation-id';

const MAX_IDENTITY_LENGTH = 512;

/** Window event other features dispatch to open a local session: `detail` is `{ provider, slug, sessionId, title? }`. */
export const OPEN_SESSION_EVENT = 'cortex:open-session';

interface CompletionIdentity {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

interface NotificationActivationPayload {
  activation?: unknown;
  pendingKind?: unknown;
}

function isBoundedIdentityPart(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_IDENTITY_LENGTH
    && !/[\u0000-\u001f\u007f]/.test(value);
}

export function parseTaskNotificationIdentity(value: unknown): CompletionIdentity | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const payload = value as NotificationActivationPayload;
  const candidate = (payload.activation && typeof payload.activation === 'object'
    ? payload.activation
    : value) as Partial<CompletionIdentity> & { type?: unknown };
  if (candidate.type !== undefined && candidate.type !== 'durable') return null;
  if (!(ENGINE_KINDS as readonly string[]).includes(candidate.provider ?? '')) return null;
  if (!isBoundedIdentityPart(candidate.slug) || !isBoundedIdentityPart(candidate.sessionId)) return null;
  return { provider: candidate.provider as EngineKind, slug: candidate.slug, sessionId: candidate.sessionId };
}

/** Bridges a main-process notification click into the existing cold-open path. */
export function useTaskNotificationActivation(
  openChat: OpenChat,
  onRevealRequest?: (request: TaskNotificationSidebarRevealRequest) => void,
  onProviderChange?: (provider: EngineKind) => void,
): void {
  const ui = useTranslations('interfaceLabels');
  const openChatRef = useRef(openChat);
  openChatRef.current = openChat;
  const onRevealRequestRef = useRef(onRevealRequest);
  onRevealRequestRef.current = onRevealRequest;
  const revealRequestIdRef = useRef(0);

  useEffect(() => {
    const activate = (value: unknown, title?: string) => {
      const identity = parseTaskNotificationIdentity(value);
      if (!identity) {
        const activation = value && typeof value === 'object' && !Array.isArray(value)
          ? (value as NotificationActivationPayload).activation
          : null;
        if (activation && typeof activation === 'object' && (activation as { type?: unknown }).type === 'draft') {
          window.alert(ui('taskPending'));
        }
        return;
      }
      const source = cliSourceForProvider(identity.provider);
      onProviderChange?.(identity.provider);
      const key = `${identity.provider}:${source}:${identity.slug}:${identity.sessionId}`;
      const query = new URLSearchParams({ provider: identity.provider });
      const url = `/api/session/${encodeURIComponent(identity.slug)}/${encodeURIComponent(identity.sessionId)}?${query}`;
      openChatRef.current(key, {
        title: title || identity.sessionId,
        meta: identity.provider === 'claude' ? identity.sessionId : `${providerLabel(identity.provider)} · ${identity.sessionId}`,
        source,
        url,
        sendUrl: isInstalledAppConversationSessionId(identity.sessionId) ? undefined : url,
      });
      const pendingKind = (value as NotificationActivationPayload).pendingKind;
      if (pendingKind === null || pendingKind === undefined || pendingKind === 'autoreply') {
        revealRequestIdRef.current += 1;
        onRevealRequestRef.current?.({
          ...identity,
          id: revealRequestIdRef.current,
          source,
          key,
          ...((value as NotificationActivationPayload).pendingKind === 'autoreply' ? { sidebarTab: 'autoreply' as const } : {}),
        });
      }
    };
    const onWindowEvent = (event: Event) => {
      const detail = (event as CustomEvent).detail as { title?: unknown } | null;
      activate(detail, typeof detail?.title === 'string' ? detail.title : undefined);
    };
    window.addEventListener(OPEN_SESSION_EVENT, onWindowEvent);
    const unsubscribe = window.claudeSessions?.taskNotifications?.onOpenSession?.((value) => activate(value));
    return () => {
      window.removeEventListener(OPEN_SESSION_EVENT, onWindowEvent);
      unsubscribe?.();
    };
  }, [onProviderChange, ui]);
}
