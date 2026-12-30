export type ClaudeVoiceState = 'capturing' | 'thinking' | 'speaking' | 'armed';

/** What the server relays to the renderer, one NDJSON line each. */
export type ClaudeVoiceEvent =
  /** The hidden setup turn is over; the call may be heard and listened to. */
  | { type: 'ready' }
  | { type: 'state'; state: ClaudeVoiceState }
  | { type: 'partial'; text: string }
  | { type: 'line'; role: 'user' | 'assistant'; text: string; id: string }
  | { type: 'task'; taskId: string; text: string }
  | { type: 'follow_up'; taskId: string; text: string }
  | { type: 'task_stop'; taskId: string }
  | { type: 'error'; error: string }
  | { type: 'closed' };

export type ClaudeTaskOutcome = 'done' | 'failed' | 'stopped';

export interface ClaudeVoiceFrameResult {
  send: Record<string, unknown>[];
  events: ClaudeVoiceEvent[];
}

export declare function claudeVoiceUrl(input: {
  orgId: string;
  agentSubject: string;
  language?: string;
  timezone?: string;
  voice?: string;
}): string;

export declare class ClaudeVoiceProtocol {
  constructor(agent: { name: string; setup: string });
  receive(frame: unknown): ClaudeVoiceFrameResult;
  ack(): Record<string, unknown>;
  say(words: string): Record<string, unknown>;
  result(taskId: string, outcome: ClaudeTaskOutcome, reply: string): Record<string, unknown> | null;
  status(taskId: string, message: string): Record<string, unknown> | null;
}
