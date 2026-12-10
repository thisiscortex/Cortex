export interface SessionTranscriptHistoryLoadProgress {
  readonly status: 'loading' | 'limited';
  readonly pagesLoaded: number;
  readonly entriesLoaded: number;
  readonly messagesAdded: number;
  readonly userTurnsAdded: number;
  /** True when cursor progress has not yet crossed an earlier user-turn boundary. */
  readonly sameTurn: boolean;
}
