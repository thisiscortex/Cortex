import type { EngineKind } from './engines/types';
import {
  RECENT_WINDOW_CONVERSATION_SEARCH_SIZE,
  type ConversationSearchCapability,
} from './conversation-search-types';

export const UI_CONVERSATION_SOURCE_IDS = ['chatgpt', 'claude', 'gemini', 'grok-web'] as const;
export type UiConversationSource = (typeof UI_CONVERSATION_SOURCE_IDS)[number];

// Sidebar history follows the engine, independently of the floating side chat.
export const SIDEBAR_CHAT_SOURCE: Readonly<Record<EngineKind, UiConversationSource | null>> = {
  claude: 'claude',
  codex: 'chatgpt',
  antigravity: 'gemini',
  grok: 'grok-web',
  meta: null,
  kimi: null,
  local: null,
};

export const WEB_CONVERSATION_SOURCE_IDS = ['gemini', 'grok-web'] as const;
export type WebConversationSource = (typeof WEB_CONVERSATION_SOURCE_IDS)[number];

export type ContinueInCliTarget = Exclude<EngineKind, 'local'>;

export const CONTINUE_IN_CLI_TARGETS: ReadonlyArray<{ value: ContinueInCliTarget; label: string }> = [
  { value: 'codex', label: 'Codex' },
  { value: 'meta', label: 'Meta (Muse Spark)' },
  { value: 'claude', label: 'Claude Code' },
  { value: 'antigravity', label: 'Antigravity' },
  { value: 'grok', label: 'Grok CLI' },
  { value: 'kimi', label: 'Kimi CLI' },
];

export interface UiConversationSourceCapabilities {
  label: string;
  continueInCli:
    | { supported: true; defaultTarget: ContinueInCliTarget }
    | { supported: false; reason: string };
  conversationUrl: (id: string) => string;
  requiresDesktop: boolean;
  search: ConversationSearchCapability;
  /** The provider's own server-side "Lock chat" (account PIN), driven from the
   *  chat list context menu. Unrelated to Cortex's local encrypted chat lock. */
  serverChatLock: boolean;
}

export const UI_CONVERSATION_SOURCES: Record<UiConversationSource, UiConversationSourceCapabilities> = {
  chatgpt: {
    label: 'ChatGPT',
    continueInCli: { supported: true, defaultTarget: 'codex' },
    conversationUrl: (id) => `https://chatgpt.com/c/${id}`,
    requiresDesktop: false,
    serverChatLock: true,
    search: {
      scope: 'account',
      matches: 'title+body',
      disclosure: 'Searches your ChatGPT account conversation index through the existing ChatGPT route.',
    },
  },
  claude: {
    label: 'Claude.ai',
    continueInCli: { supported: true, defaultTarget: 'claude' },
    conversationUrl: (id) => `https://claude.ai/chat/${id}`,
    requiresDesktop: false,
    serverChatLock: false,
    search: {
      scope: 'account',
      matches: 'title+body',
      disclosure: 'Searches your Claude.ai account conversation index through the existing Claude route.',
    },
  },
  gemini: {
    label: 'Gemini',
    continueInCli: { supported: true, defaultTarget: 'antigravity' },
    conversationUrl: (id) => `https://gemini.google.com/app/${id}`,
    requiresDesktop: true,
    serverChatLock: false,
    search: {
      scope: 'recent-window',
      matches: 'title+opened-bodies',
      windowSize: RECENT_WINDOW_CONVERSATION_SEARCH_SIZE,
      disclosure: 'Searches titles in the loaded 100-conversation window and bodies from conversations opened in this app session.',
    },
  },
  'grok-web': {
    label: 'Grok.com',
    continueInCli: { supported: true, defaultTarget: 'grok' },
    conversationUrl: (id) => `https://grok.com/c/${id}`,
    requiresDesktop: true,
    serverChatLock: false,
    search: {
      scope: 'recent-window',
      matches: 'title+opened-bodies',
      windowSize: RECENT_WINDOW_CONVERSATION_SEARCH_SIZE,
      disclosure: 'Searches titles in the loaded 100-conversation window and bodies from conversations opened in this app session.',
    },
  },
};

export function isUiConversationSource(value: unknown): value is UiConversationSource {
  return UI_CONVERSATION_SOURCE_IDS.includes(value as UiConversationSource);
}

export function isWebConversationSource(value: unknown): value is WebConversationSource {
  return WEB_CONVERSATION_SOURCE_IDS.includes(value as WebConversationSource);
}

export function uiConversationSourceLabel(source: UiConversationSource): string {
  return UI_CONVERSATION_SOURCES[source].label;
}

export function uiConversationSourceUrl(source: UiConversationSource, conversationId: string): string {
  return UI_CONVERSATION_SOURCES[source].conversationUrl(conversationId);
}

export function conversationSearchCapability(source: UiConversationSource): ConversationSearchCapability {
  return UI_CONVERSATION_SOURCES[source].search;
}

export function supportsServerChatLock(source: UiConversationSource): boolean {
  return UI_CONVERSATION_SOURCES[source].serverChatLock;
}

export function continueInCliCapability(source: UiConversationSource) {
  return UI_CONVERSATION_SOURCES[source].continueInCli;
}

export function defaultContinueInCliTarget(source: UiConversationSource): ContinueInCliTarget | null {
  const capability = continueInCliCapability(source);
  return capability.supported ? capability.defaultTarget : null;
}
