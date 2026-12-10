import { useCallback, useRef, useState } from 'react';
import type { SessionStreamEvent } from '@/lib/session-stream-events';
import {
  applySessionStreamEvent,
  createInitialSessionStreamState,
  type SessionStreamCommand,
  type SessionStreamState,
} from '@/lib/session-stream-reducer';

/**
 * Frames a fetch Response body of newline-delimited JSON into individual
 * parsed objects. Byte-for-byte the same split/decode/JSON.parse algorithm
 * `SessionsApp.tsx`'s inline `readNdjson` uses, factored out so a second
 * consumer (the chat-hud observer, and this hook) doesn't hand-rewrite line
 * framing. Malformed lines are skipped rather than thrown, matching the
 * existing behavior.
 */
export async function readNdjsonLines(
  res: Response,
  onMessage: (msg: SessionStreamEvent) => void,
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Empty response body');
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: SessionStreamEvent;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    onMessage(msg);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      flush(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 1);
    }
  }
  flush(buffer);
}

export interface UseSessionStreamOptions {
  /** URL used to route approval decisions; forwarded into the reducer. */
  approvalUrl: string;
  onCommand?: (command: SessionStreamCommand) => void;
}

export interface UseSessionStreamResult {
  state: SessionStreamState;
  /** Feeds a Response's NDJSON body through the shared reducer, updating state as it goes. */
  consume: (res: Response) => Promise<SessionStreamState>;
  reset: () => void;
}

/**
 * Thin, side-effect-light adapter around `session-stream-reducer.ts` for any
 * renderer that owns or observes a session NDJSON stream — today the
 * chat-hud shell and its tests; not yet wired into `SessionsApp.tsx`'s own
 * direct-POST path, which keeps its inline dispatch authoritative per the
 * Stage 1 strangler plan (plans/cortex-chat-hud/04-implementation-sequence.md).
 */
export function useSessionStream(options: UseSessionStreamOptions): UseSessionStreamResult {
  const { approvalUrl, onCommand } = options;
  const [state, setState] = useState<SessionStreamState>(() => createInitialSessionStreamState());
  const stateRef = useRef(state);
  stateRef.current = state;

  const consume = useCallback(
    async (res: Response) => {
      await readNdjsonLines(res, (msg) => {
        const { state: next, commands } = applySessionStreamEvent(stateRef.current, msg, approvalUrl);
        stateRef.current = next;
        setState(next);
        for (const command of commands) onCommand?.(command);
      });
      return stateRef.current;
    },
    [approvalUrl, onCommand],
  );

  const reset = useCallback(() => {
    const initial = createInitialSessionStreamState();
    stateRef.current = initial;
    setState(initial);
  }, []);

  return { state, consume, reset };
}
