import { ENGINE_KINDS, type EngineKind } from './engines/types';

/**
 * Renderer-side (no React) query/target parsing and typed bridge facades for
 * the plans/cortex-chat-hud feature. Mirrors the validation in
 * electron/chat-hud-url.js — kept as a separate TypeScript implementation
 * because the renderer bundle can't require Electron's CommonJS main-process
 * module, but the two must agree on what counts as a valid identity.
 */

const MAX_IDENTITY_LENGTH = 512;

export interface ChatHudSessionTarget {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  draft?: false;
}

export interface ChatHudDraftTarget {
  provider: EngineKind;
  draft: true;
}

export type ChatHudTarget = ChatHudSessionTarget | ChatHudDraftTarget;

export interface ChatHudComputerControlOnOpen {
  enabled: true;
  needsPersist: boolean;
}

/**
 * Opening or retargeting the HUD is the product-level opt-in for Computer on
 * that session. Drafts carry the enabled value into their first turn; durable
 * sessions persist it only when their existing setting is not already on.
 */
export function resolveChatHudComputerControlOnOpen(persisted: unknown): ChatHudComputerControlOnOpen {
  return { enabled: true, needsPersist: persisted !== true };
}

export function isChatHudSessionTarget(target: ChatHudTarget | null): target is ChatHudSessionTarget {
  return !!target && target.draft !== true;
}

function isEngineKind(value: string | null): value is EngineKind {
  return !!value && (ENGINE_KINDS as readonly string[]).includes(value);
}

function isBoundedNonEmptyString(value: string | null): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTITY_LENGTH;
}

/** True when the current document was loaded as the chat-hud window (set pre-paint by app/layout.tsx). */
export function isChatHudWindow(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-cortex-window') === 'chat-hud';
}

/** Parses a validated persisted-session or provider-only new-draft HUD target. */
export function parseChatHudTarget(search: string): ChatHudTarget | null {
  const params = new URLSearchParams(search);
  if (params.get('cortexWindow') !== 'chat-hud') return null;
  const provider = params.get('provider');
  if (!isEngineKind(provider)) return null;
  if (params.get('draft') === '1') return { provider, draft: true };
  const slug = params.get('slug');
  const sessionId = params.get('sessionId');
  if (!isBoundedNonEmptyString(slug) || !isBoundedNonEmptyString(sessionId)) return null;
  return { provider, slug, sessionId };
}

export interface ChatHudWindowBridge {
  ready: (identity: ChatHudTarget | { jarvis: true }) => Promise<unknown>;
  setTarget: (identity: ChatHudTarget) => Promise<unknown>;
  setIgnoreMouse: (ignore: boolean) => Promise<unknown>;
  moveBy: (delta: { x: number; y: number }) => Promise<unknown>;
  setCollapsed: (collapsed: boolean) => Promise<unknown>;
  /** A chat asked by voice for Jarvis Live while its HUD was already open. */
  onJarvisStart?: (listener: () => void) => () => void;
  onCollapsed: (listener: (collapsed: boolean) => void) => () => void;
  /** Which edge of the Jarvis window the bar belongs on. */
  onAnchor?: (listener: (anchor: 'top' | 'bottom') => void) => () => void;
  /** `openConversation` (Jarvis HUD only) asks the workspace to show that ChatGPT conversation. */
  close: (options?: { openConversation?: { id: string; title: string } | null }) => Promise<unknown>;
  // Lets the HUD window itself request a different session — the provider
  // switcher (ChatHudShell) calls this directly, unlike `open`/`goto` which
  // only the main window or Electron main ever drive.
  retarget: (identity: ChatHudTarget) => Promise<unknown>;
  onGoto: (listener: (identity: ChatHudTarget) => void) => () => void;
  onCursor: (listener: (point: { x: number; y: number } | null) => void) => () => void;
}

export interface ChatHudMainBridgeStatus {
  available: boolean;
  open: boolean;
  target: ChatHudTarget | null;
}

export interface ChatHudMainBridge {
  status: () => Promise<ChatHudMainBridgeStatus>;
  open: (identity: ChatHudTarget) => Promise<ChatHudMainBridgeStatus>;
  close: () => Promise<ChatHudMainBridgeStatus>;
  onChanged: (listener: (status: ChatHudMainBridgeStatus) => void) => () => void;
  openJarvisLive?: (returnTo: ChatHudReturnTo | null) => Promise<ChatHudMainBridgeStatus>;
  onJarvisTranscript?: (listener: (transcript: ChatHudTranscript) => void) => () => void;
  onJarvisLine?: (listener: (said: ChatHudLine) => void) => () => void;
  /** Jarvis Live was asked to carry on as the chat voice: Jarvis Turbo or normal Jarvis. */
  onJarvisTurbo?: (listener: (handoff: ChatHudTurbo) => void) => () => void;
}

/** One line of a running Jarvis Live conversation; the same `id` again replaces its text. */
export interface ChatHudLine {
  returnTo: ChatHudReturnTo;
  line: { id: string; role: 'user' | 'assistant'; text: string };
}

/** The chat whose voice turned Jarvis Live on. */
export interface ChatHudReturnTo {
  provider: 'codex' | 'claude';
  slug: string;
  sessionId: string;
  title: string;
}

export interface ChatHudTranscript {
  returnTo: ChatHudReturnTo;
  conversation: ChatHudOpenConversation;
  messages: Array<{ role: 'user' | 'assistant'; text: string }>;
  /** What Jarvis Live did on the computer, oldest first. */
  actions: string[];
}

export interface ChatHudTurbo {
  /** Null when Jarvis Live was not opened from a chat. */
  returnTo: ChatHudReturnTo | null;
  /** Skyreverse is Turbo; CUA is normal Jarvis. */
  backend: 'skydive-reverse' | 'cua';
  messages: ChatHudTranscript['messages'];
  actions: string[];
}

export interface ChatHudOpenConversation {
  source: 'chatgpt';
  id: string;
  title: string;
}

/** The HUD window's own dedicated preload bridge (electron/chat-hud-preload.js). Null outside the HUD window/Electron. */
export function getChatHudWindowBridge(): ChatHudWindowBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { chatHud?: ChatHudWindowBridge }).chatHud;
  return bridge ?? null;
}

/** The main window's bridge for opening/closing/observing the HUD (electron/preload.js `claudeSessions.chatHud`). Null outside Electron. */
export function getChatHudMainBridge(): ChatHudMainBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { claudeSessions?: { chatHud?: ChatHudMainBridge } }).claudeSessions?.chatHud;
  return bridge ?? null;
}

/**
 * Sources version 1 supports for the HUD (plans/cortex-chat-hud/README.md
 * "Scope"): existing cwd-backed local sessions across all seven engines. Web
 * sources (Claude.ai, ChatGPT/Codex web, Gemini, Grok.com) and Cowork are
 * deliberately excluded, and an unsupported source must fail clearly rather
 * than silently degrade.
 */
export function isChatHudEligibleProvider(provider: EngineKind): boolean {
  return (ENGINE_KINDS as readonly EngineKind[]).includes(provider);
}

/**
 * Same mapping as `cliSourceForProvider` in components/SessionsApp.tsx
 * (kept as a separate copy because that function is module-private): the
 * `ChatView` `source` prop distinguishes antigravity/grok/kimi visually,
 * while claude/codex/local all render as the generic 'local' CLI source.
 */
export function chatHudSourceForProvider(provider: EngineKind): 'local' | 'antigravity' | 'grok' | 'kimi' {
  if (provider === 'antigravity') return 'antigravity';
  if (provider === 'grok') return 'grok';
  if (provider === 'kimi') return 'kimi';
  return 'local';
}

/**
 * The HUD uses ChatView's assistant avatar, whose `source` alone cannot
 * distinguish Claude, Codex, and Local because all three are local CLI
 * sources. Keep this provider-to-mark decision next to the HUD source mapping
 * so switching a draft provider updates both pieces of presentation state.
 */
export type ChatHudAssistantBrand = 'openai' | 'codex' | 'claude' | 'gemini' | 'grok' | 'kimi' | 'meta';

export function chatHudAssistantBrandForProvider(provider: EngineKind): ChatHudAssistantBrand {
  switch (provider) {
    case 'codex': return 'codex';
    case 'meta': return 'meta';
    case 'local': return 'openai';
    case 'antigravity': return 'gemini';
    case 'grok': return 'grok';
    case 'kimi': return 'kimi';
    case 'claude': return 'claude';
  }
}
