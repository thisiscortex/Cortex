export interface VoiceHistoryTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  /** Read-response ordinal; not authority for provider transcript actions. */
  sequence?: number;
}
