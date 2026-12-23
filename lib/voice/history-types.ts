export interface VoiceHistoryTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  /** Read-response ordinal; not authority for provider transcript actions. */
  sequence?: number;
  /** A direct `screen_task`: the card under this row follows its transcript. */
  screenTask?: { call: string; since: number };
}
