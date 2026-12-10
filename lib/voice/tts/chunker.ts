const ABBREVIATIONS = new Set([
  'e.g.', 'i.e.', 'etc.', 'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'vs.', 'v.v.',
]);

/**
 * Inline `backtick` spans are usually short, speakable identifiers — a branch
 * name, filename, flag, commit hash. Those must be read aloud (asking "which
 * branch?" and hearing "the code is on screen" is the failure this guards
 * against). Only spans that are long or clearly punctuation-heavy code are
 * summarized instead.
 */
function speakInlineCode(inner: string): string {
  const token = inner.trim();
  if (!token) return ' ';
  const looksLikeCode = token.length > 40
    || token.split(/\s+/).length > 4
    || /[(){}\[\];=<>|&]/.test(token);
  return looksLikeCode ? ' The code is on screen. ' : ` ${token} `;
}

export function stripSpeechMarkup(value: string): string {
  return value
    // Multi-line fenced code is genuinely unspeakable; summarize it. Inline
    // code is handled per-span so short identifiers are still spoken.
    .replace(/```[\s\S]*?```/g, ' The code is on screen. ')
    .replace(/`([^`]+)`/g, (_, inner) => speakInlineCode(inner))
    .replace(/!?(?:\[([^\]]+)\])\((?:[^)]+)\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*+] |\d+\. )/gm, '')
    .replace(/[*_~>#]/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    // Emoji do not carry stable spoken content across system voices.
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSentenceBoundary(text: string, index: number): boolean {
  const mark = text[index];
  if (!/[.!?…]/.test(mark)) return false;
  const next = text[index + 1];
  if (next && !/\s/.test(next)) return false;
  if (mark === '.' && /\d$/.test(text.slice(0, index)) && /^\d/.test(text.slice(index + 1))) return false;
  const word = text.slice(0, index + 1).match(/[\p{L}.]+$/u)?.[0]?.toLowerCase() || '';
  return !ABBREVIATIONS.has(word);
}

function isClauseBoundary(text: string, index: number): boolean {
  const mark = text[index];
  if (!/[,;:\u2014\u2013]/.test(mark)) return false;
  const next = text[index + 1];
  if (next && !/\s/.test(next)) return false;
  // Do not split a number such as "1,000" or "3:45".
  if (/\d/.test(text[index - 1] || '') && /^\d/.test(next || '')) return false;
  return true;
}

function safeWordSplit(text: string, preferredLength: number): number {
  const bounded = Math.min(preferredLength, text.length - 1);
  for (let index = bounded; index > 0; index -= 1) {
    if (/\s/.test(text[index])) return index + 1;
  }
  return 0;
}

export interface SentenceChunkerOptions {
  /** Minimum characters before the first complete sentence can speak. */
  firstMinimumChars?: number;
  /**
   * Opt into a bounded low-latency mode. Short complete sentences still stay
   * together; a longer thought is split at a natural clause or word boundary.
   */
  preferredChunkChars?: number;
  /** Extra characters a complete sentence may exceed `preferredChunkChars`. */
  completeSentenceSlackChars?: number;
  /** Minimum characters before a comma/semicolon/colon may split a chunk. */
  clauseMinimumChars?: number;
}

/** Buffers model deltas into natural, speakable sentence-sized chunks. */
export class SentenceChunker {
  private buffer = '';
  private emitted = 0;

  constructor(private readonly options: SentenceChunkerOptions = {}) {}

  push(delta: string): string[] {
    this.buffer += delta;
    const chunks: string[] = [];
    while (this.buffer.trim()) {
      const isFirstChunk = this.emitted === 0;
      const preferredLength = this.options.preferredChunkChars;
      const minimum = preferredLength
        ? (this.options.firstMinimumChars ?? 15)
        : isFirstChunk ? (this.options.firstMinimumChars ?? 15) : 60;
      const forcedLength = preferredLength ?? (isFirstChunk ? 40 : 60);
      let split = 0;
      let sentenceSplit = 0;
      for (let index = 0; index < this.buffer.length; index += 1) {
        if (isSentenceBoundary(this.buffer, index) && index + 1 >= minimum) {
          sentenceSplit = index + 1;
          break;
        }
      }
      if (!preferredLength || (sentenceSplit && sentenceSplit <= preferredLength + (this.options.completeSentenceSlackChars ?? 0))) {
        split = sentenceSplit;
      }
      if (!split && preferredLength) {
        const clauseMinimum = Math.min(this.options.clauseMinimumChars ?? preferredLength, preferredLength);
        for (let index = clauseMinimum - 1; index < Math.min(this.buffer.length, preferredLength); index += 1) {
          if (isClauseBoundary(this.buffer, index)) {
            split = index + 1;
            break;
          }
        }
      }
      if (!split && this.buffer.length >= forcedLength) split = safeWordSplit(this.buffer, forcedLength);
      if (!split && sentenceSplit) split = sentenceSplit;
      if (!split) break;
      const spoken = stripSpeechMarkup(this.buffer.slice(0, split));
      this.buffer = this.buffer.slice(split);
      if (spoken) {
        chunks.push(spoken);
        this.emitted += 1;
      }
    }
    return chunks;
  }

  flush(): string[] {
    const spoken = stripSpeechMarkup(this.buffer);
    this.buffer = '';
    if (!spoken) return [];
    this.emitted += 1;
    return [spoken];
  }
}
