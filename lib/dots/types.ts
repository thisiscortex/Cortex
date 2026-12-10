/**
 * ChatGPT Dots: an always-on agent ("dot") the user messages in a DM room on
 * chatgpt.com. Cortex reaches it through the same Codex OAuth token as the
 * other ChatGPT web features (see lib/codex-web.ts). Shapes here are the
 * renderer-facing, sanitized view; raw backend objects never leave lib/dots.
 */

export interface DotSummary {
  id: string;
  name: string;
  /** Signed image URL on oaiusercontent.com; may expire, so the UI falls back to initials. */
  avatarUrl: string | null;
  /** Backend accent name such as "gray" or "blue". */
  color: string | null;
  roomId: string;
  isPrimary: boolean;
  paused: boolean;
}

/** A link card attached to a message (pasted from the phone, or shared by the dot). */
export interface DotLink {
  url: string;
  title: string | null;
  description: string | null;
  thumbnailUrl: string | null;
}

export type DotActivityStatus = 'running' | 'done' | 'failed';

/** Work the dot did in its cloud browser, posted as a message with no text. */
export interface DotActivity {
  title: string;
  status: DotActivityStatus;
  /** One line on how it ended, once it has. */
  summary: string | null;
}

export interface DotMessage {
  id: string;
  /** True when the dot wrote it; false for the account owner. */
  fromDot: boolean;
  /** May be empty when the message is only links or an activity. */
  text: string;
  createdAt: string;
  /** Set on messages Cortex (or another client) sent with a stable send id. */
  requestId: string | null;
  links?: DotLink[];
  activity?: DotActivity | null;
}

export type DotsAvailability =
  | 'unknown'
  /** No Codex login, or the token cannot reach chatgpt.com. */
  | 'signed_out'
  /** Signed in, but this account has no dot. */
  | 'none'
  | 'ready';

export interface DotThread {
  dot: DotSummary;
  /** Newest window of the room, oldest first. */
  messages: DotMessage[];
  /** The dot is expected to answer: a sent message has no reply yet. */
  awaitingReply: boolean;
  /** Title of the browser task the dot is running now, if any. */
  runningActivity: string | null;
  /** When the account last read this room, on any device (ISO time). */
  lastReadAt: string | null;
}

/**
 * The ChatGPT desktop app on this Mac. Dot reminders and scheduled tasks only
 * fire while it runs. Null where Cortex cannot tell (not macOS).
 */
export interface ChatGptAppStatus {
  installed: boolean;
  running: boolean;
}

export interface DotsSnapshot {
  availability: DotsAvailability;
  threads: DotThread[];
  /** Epoch ms of the last successful refresh from chatgpt.com. */
  refreshedAt: number | null;
  /** Short, user-facing reason when the last refresh failed. */
  error: string | null;
  chatgptApp: ChatGptAppStatus | null;
}

export const DOT_MESSAGE_MAX_LENGTH = 8_000;
