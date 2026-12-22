/** The words of one message part: typed text, or what was said in a voice call. */
export function chatGptPartText(part: unknown): string {
  if (typeof part === 'string') return part;
  const spoken = part as { content_type?: unknown; text?: unknown } | null;
  return spoken?.content_type === 'audio_transcription' && typeof spoken.text === 'string' ? spoken.text : '';
}
