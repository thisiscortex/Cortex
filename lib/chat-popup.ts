import { ENGINE_KINDS, type EngineKind } from './engines/types';

const MAX_IDENTITY_LENGTH = 512;

export interface ChatPopupTarget {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

export interface ChatPopupMainBridge {
  open: (target: ChatPopupTarget) => Promise<{ open: true; target: ChatPopupTarget }>;
  onContinueRequest?: (callback: (request: ChatPopupContinueRequest) => void) => () => void;
  continueActive?: (requestId: string) => Promise<boolean>;
  resolveContinue?: (requestId: string, result: { ok: boolean; code?: string }) => Promise<boolean>;
}

export interface ChatPopupContinueRequest {
  requestId: string;
  source: ChatPopupTarget & { title: string };
  targetProvider: EngineKind;
}

export interface ChatPopupWindowBridge {
  ready: (target: ChatPopupTarget) => Promise<{ open: true; target: ChatPopupTarget }>;
  close: () => Promise<boolean>;
  setAttention: (pendingKind: 'approval' | 'question' | null) => Promise<boolean>;
  continueTo?: (provider: EngineKind, title: string) => Promise<{ ok: boolean; code?: string }>;
}

function isBoundedIdentityPart(value: string | null): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_IDENTITY_LENGTH
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function isEngineKind(value: string | null): value is EngineKind {
  return !!value && (ENGINE_KINDS as readonly string[]).includes(value);
}

export function parseChatPopupTarget(search: string): ChatPopupTarget | null {
  const params = new URLSearchParams(search);
  if (params.get('cortexWindow') !== 'chat-popup') return null;
  const provider = params.get('provider');
  const slug = params.get('slug');
  const sessionId = params.get('sessionId');
  if (!isEngineKind(provider) || !isBoundedIdentityPart(slug) || !isBoundedIdentityPart(sessionId)) return null;
  return { provider, slug, sessionId };
}

export function getChatPopupMainBridge(): ChatPopupMainBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { claudeSessions?: { chatPopup?: ChatPopupMainBridge } }).claudeSessions?.chatPopup ?? null;
}

export function getChatPopupWindowBridge(): ChatPopupWindowBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { chatPopup?: ChatPopupWindowBridge }).chatPopup ?? null;
}
