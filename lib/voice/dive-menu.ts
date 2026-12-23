/**
 * View > Dive is answered by the chat composer that can start a call. With none
 * on screen, the workspace opens a new session and that composer takes it up.
 */
type Composer = () => boolean;

// A request no composer took up in time must not open the microphone later.
const EXPIRES_MS = 30_000;

let composer: Composer | null = null;
let requestedAt = 0;

export function requestDive(openSession: () => void): void {
  if (composer?.()) return;
  requestedAt = Date.now();
  openSession();
}

/** `answer` returns false while this composer cannot make a call. */
export function answerDive(answer: Composer): () => void {
  composer = answer;
  if (Date.now() - requestedAt < EXPIRES_MS && answer()) requestedAt = 0;
  return () => { if (composer === answer) composer = null; };
}
