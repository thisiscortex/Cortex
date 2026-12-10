import type { UiConversationSource } from './ui-conversation-sources';

export type ConversationSearchScope = 'account' | 'recent-window';
export type ConversationSearchMatchKind = 'title' | 'body';
export type ConversationSearchMatchCoverage = 'title' | 'title+body' | 'title+opened-bodies';

export interface ConversationSearchCapability {
  scope: ConversationSearchScope;
  matches: ConversationSearchMatchCoverage;
  windowSize?: number;
  disclosure: string;
}

export type ConversationSearchEntity = 'chat' | 'image' | 'document' | 'project';

export interface ConversationSearchHit {
  source: UiConversationSource;
  /** What kind of result this is. Non-chat entities come only from ChatGPT. */
  entity: ConversationSearchEntity;
  id: string;
  name: string;
  updatedAt?: string;
  createdAt?: string;
  preview?: string;
  matchedOn: ConversationSearchMatchKind;
  /** Library files only: download id for the library-file proxy. */
  fileId?: string;
  mimeType?: string;
  fileExtension?: string;
  /** Images only: pre-signed 256px estuary URL for a cheap list thumbnail. */
  thumbnailUrl?: string;
}

export interface ConversationSearchState {
  status: 'idle' | 'searching' | 'done' | 'error';
  query: string;
  hits: ConversationSearchHit[];
  capability: ConversationSearchCapability;
  error: string | null;
}

export const SIDE_CHAT_RECENT_CONVERSATION_COUNT = 6;
export const CONVERSATION_SEARCH_RESULT_LIMIT = 25;
export const RECENT_WINDOW_CONVERSATION_SEARCH_SIZE = 100;
