/**
 * After Jarvis Live closes, the chat that opened it gets its voice call back.
 * The workspace asks for that here; the composer of that chat takes it up.
 */
export type VoiceResume = { sessionId: string; prompt: string };

const EVENT = 'cortex:jarvis-voice-resume';
// A request no composer took up in time must not open the microphone later.
const EXPIRES_MS = 30_000;
// The realtime append route accepts 8 KiB; spoken text can be 3 bytes a letter.
const TRANSCRIPT_CHARS = 1_800;
const ACTION_CHARS = 700;

let pending: (VoiceResume & { at: number }) | null = null;

export function voiceResumePrompt(messages: Array<{ role: 'user' | 'assistant'; text: string }>, actions: string[] = []): string {
  const done: string[] = [];
  for (let index = actions.length - 1, room = ACTION_CHARS; index >= 0 && actions[index].length <= room; index -= 1) {
    done.unshift(actions[index]);
    room -= actions[index].length;
  }
  const lines: string[] = [];
  let room = TRANSCRIPT_CHARS;
  // Newest first, so a long conversation loses its beginning rather than its end.
  for (let index = messages.length - 1; index >= 0 && room > 0; index -= 1) {
    const { role, text } = messages[index];
    const line = `${role === 'user' ? 'Me' : 'Jarvis Live'}: ${text.replace(/\s+/g, ' ').trim()}`.slice(0, Math.min(600, room));
    lines.unshift(line);
    room -= line.length;
  }
  return [
    'I just closed Jarvis Live and came back to this chat. Remember this record of it. This is what was said there:',
    ...lines,
    ...(done.length ? ['These are the actions Jarvis Live performed on the computer:', ...done] : []),
    'Now only welcome me back in one short sentence, in the language I was speaking. Do not repeat or summarize the record.',
    'If I ask about it later, answer from this record: what was asked and what was actually done.',
    'Do not call any tool or start any task now.',
  ].join('\n');
}

export function requestVoiceResume(resume: VoiceResume): void {
  pending = { ...resume, at: Date.now() };
  window.dispatchEvent(new Event(EVENT));
}

/** Hands the request to the first composer of that chat that can act on it. */
export function takeVoiceResume(sessionId: string): VoiceResume | null {
  if (!pending || pending.sessionId !== sessionId || Date.now() - pending.at > EXPIRES_MS) return null;
  const taken = pending;
  pending = null;
  return taken;
}

export function onVoiceResumeRequested(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
