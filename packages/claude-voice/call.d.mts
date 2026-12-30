import type { ClaudeTaskOutcome, ClaudeVoiceEvent } from './protocol.mjs';

export declare class ClaudeVoiceUnavailableError extends Error {
  readonly code: 'claude_voice_unavailable';
}

export interface ClaudeCall {
  answerSdp: string;
  readonly closed: boolean;
  stop(): void;
  /** Buffered events are delivered first. Returns a function that detaches. */
  listen(listener: (event: ClaudeVoiceEvent) => void): () => boolean;
  say(words: string): boolean;
  result(taskId: string, outcome: ClaudeTaskOutcome, text: string): boolean;
  status(taskId: string, text: string): boolean;
}

export declare function startCall(input: {
  sdp: string;
  name: string;
  setup: string;
  language?: string;
  timezone?: string;
  voice?: string;
  getCookies: () => Promise<Record<string, string>>;
  onUnauthorized?: () => void;
  signal?: AbortSignal;
}): Promise<ClaudeCall>;
