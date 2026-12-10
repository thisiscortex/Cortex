const SENTENCE_FINAL = /[.!?…](?:[\s””')\]]*)$/u;

const FILLERS: Record<string, readonly string[]> = {
  en: ['um', 'uh', 'erm', 'like'],
};

const FUNCTION_WORDS: Record<string, readonly string[]> = {
  en: ['and', 'or', 'but', 'to', 'the', 'a', 'an', 'of', 'for', 'with', 'because'],
};

function finalWord(text: string): string {
  return text.trim().toLocaleLowerCase().match(/[\p{L}\p{N}]+$/u)?.[0] || '';
}

/**
 * MicVAD's base redemption is 250 ms. This function adds enough time to match
 * the plan's 250/500/900/1200 ms endpoint table without a second VAD model.
 */
export function endpointExtraDelay(partial: string, language: string): number {
  const text = partial.trim();
  if (!text) return 250;
  if (SENTENCE_FINAL.test(text)) return 0;
  const base = language.toLowerCase().split('-', 1)[0];
  const word = finalWord(text);
  if ((FILLERS[base] || []).includes(word)) return 950;
  if ((FUNCTION_WORDS[base] || []).includes(word)) return 650;
  // No punctuation is normally an unfinished thought. Prefer not to cut off a
  // Vietnamese tonal final just to save a few hundred milliseconds.
  return 650;
}
