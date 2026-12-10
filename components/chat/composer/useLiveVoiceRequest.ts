import { useEffect, useRef } from 'react';
import type { RealtimePersonaId } from '@/lib/voice/persona';

/**
 * A one-shot request from outside the composer (e.g. first-run onboarding):
 * `start` begins Live voice with a personality and how the call opens;
 * `append` adds a user line to the call already running. Each new `token` is
 * handled exactly once.
 *
 * `start` carries two openings because the transports differ: realtime gets
 * the user's short request followed by `openingInstruction` (rules for the
 * speech model, which must delegate work through execute_task) as one user
 * item; local voice sends `localOpeningText` straight to the provider as a
 * spoken user turn.
 */
export type LiveVoiceRequest =
  | {
    token: number;
    kind: 'start';
    persona: RealtimePersonaId;
    openingInstruction: string;
    openingText: string;
    localOpeningText: string;
    /** Trusted host context for every delegated executor turn of this call. */
    surface?: 'sweet-onboarding';
  }
  | { token: number; kind: 'append'; text: string };

export function useLiveVoiceRequest(
  request: LiveVoiceRequest | null | undefined,
  canStart: boolean,
  handle: (request: LiveVoiceRequest) => void,
): void {
  const handledTokenRef = useRef(0);
  const handleRef = useRef(handle);
  handleRef.current = handle;
  useEffect(() => {
    if (!request || handledTokenRef.current === request.token) return;
    if (request.kind === 'start' && !canStart) return;
    handledTokenRef.current = request.token;
    handleRef.current(request);
  }, [request, canStart]);
}
