import type { ChatMessage } from './types';
import type { WebConversationSource } from './ui-conversation-sources';
export type { WebConversationSource } from './ui-conversation-sources';

export type WebConversationBridgeReadOperation = 'list' | 'read' | 'send';
export type WebConversationBridgeOperation =
  | WebConversationBridgeReadOperation
  | 'auth-status'
  | 'warm'
  | 'reconnect';

export interface WebConversationSummary {
  id: string;
  name: string;
  updatedAt?: string;
  createdAt?: string;
  pinned?: boolean;
}

export interface WebConversationPage {
  items: WebConversationSummary[];
  total: number;
  limit: number;
  nextCursor: string | null;
}

export interface WebConversationDetail {
  title: string | null;
  messages: ChatMessage[];
  warnings?: string[];
}

export const WEB_HISTORY_DESKTOP_REQUIRED_CODE = 'WEB_HISTORY_DESKTOP_REQUIRED';
export const WEB_HISTORY_PROTOCOL_CHANGED_CODE = 'WEB_HISTORY_PROTOCOL_CHANGED';
export const WEB_HISTORY_RATE_LIMITED_CODE = 'WEB_HISTORY_RATE_LIMITED';
export const WEB_HISTORY_UPSTREAM_ERROR_CODE = 'WEB_HISTORY_UPSTREAM_ERROR';
export const WEB_CONVERSATION_EMPTY_MESSAGE_CODE = 'WEB_CONVERSATION_EMPTY_MESSAGE';
export const WEB_CONVERSATION_MESSAGE_TOO_LARGE_CODE = 'WEB_CONVERSATION_MESSAGE_TOO_LARGE';
export const WEB_CONVERSATION_SEND_IN_PROGRESS_CODE = 'WEB_CONVERSATION_SEND_IN_PROGRESS';
export const WEB_CONVERSATION_SEND_NOT_CONFIRMED_CODE = 'WEB_CONVERSATION_SEND_NOT_CONFIRMED';
export const GEMINI_WEB_LOGIN_REQUIRED_CODE = 'GEMINI_WEB_LOGIN_REQUIRED';
export const GEMINI_WEB_HISTORY_UNAVAILABLE_CODE = 'GEMINI_WEB_HISTORY_UNAVAILABLE';
export const GROK_WEB_LOGIN_REQUIRED_CODE = 'GROK_WEB_LOGIN_REQUIRED';
export const GROK_WEB_NOT_READY_CODE = 'GROK_WEB_NOT_READY';

export function webConversationLoginUrl(source: WebConversationSource): string {
  return source === 'gemini' ? 'https://gemini.google.com/app' : 'https://grok.com/';
}
