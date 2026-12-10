import type { SideChatReplayEntry } from './prompts';

export const SIDE_CHAT_HISTORY_LIMITS = {
  userMessages: 20,
  totalChars: 80_000,
  entryChars: 8_000,
} as const;

/**
 * The side chat's own bounded history, used only to replay it into a fresh
 * fork. Oldest exchanges are evicted first; a long entry keeps its head.
 */
export class SideChatHistory {
  private entries: SideChatReplayEntry[] = [];

  addUser(text: string): void {
    this.entries.push({ role: 'user', text: clip(text) });
    this.trim();
  }

  /** Assistant text of one turn; consecutive chunks of the same turn merge. */
  addAssistant(text: string): void {
    const value = text.trim();
    if (!value) return;
    const last = this.entries[this.entries.length - 1];
    if (last?.role === 'assistant') {
      this.entries[this.entries.length - 1] = { role: 'assistant', text: clip(`${last.text}\n\n${value}`) };
    } else {
      this.entries.push({ role: 'assistant', text: clip(value) });
    }
    this.trim();
  }

  snapshot(): readonly SideChatReplayEntry[] {
    return [...this.entries];
  }

  private trim(): void {
    const { userMessages, totalChars } = SIDE_CHAT_HISTORY_LIMITS;
    const users = () => this.entries.filter((entry) => entry.role === 'user').length;
    const chars = () => this.entries.reduce((sum, entry) => sum + entry.text.length, 0);
    // Never evict the newest entry: it is the message about to be sent.
    while (this.entries.length > 1 && (users() > userMessages || chars() > totalChars)) {
      this.entries.shift();
      // Do not start the replay with an orphaned answer.
      while (this.entries.length > 1 && this.entries[0].role === 'assistant') this.entries.shift();
    }
  }
}

function clip(text: string): string {
  const max = SIDE_CHAT_HISTORY_LIMITS.entryChars;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
