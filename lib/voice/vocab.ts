export interface VoiceVocabEntry {
  term: string;
  spoken: string[];
}

export interface VoiceVocabReplacement {
  from: string;
  to: string;
  span: [number, number];
}

export interface VoiceVocabNormalization {
  raw: string;
  normalized: string;
  replacements: VoiceVocabReplacement[];
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'can', 'do', 'does',
  'for', 'from', 'go', 'has', 'have', 'he', 'her', 'his', 'i', 'if', 'in', 'is',
  'it', 'me', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'she', 'so', 'the',
  'their', 'there', 'they', 'this', 'to', 'up', 'we', 'what', 'when', 'where',
  'who', 'why', 'with', 'you',
]);

interface TokenSpan {
  text: string;
  start: number;
  end: number;
}

export function normalizeTranscript(text: string, lexicon: VoiceVocabEntry[]): VoiceVocabNormalization {
  const raw = text;
  const tokens = tokenize(text);
  const replacements: VoiceVocabReplacement[] = [];
  const usable = lexicon
    .filter((entry) => entry.term && entry.spoken.length)
    .slice(0, 3000);

  for (let index = 0; index < tokens.length; index += 1) {
    for (let width = Math.min(3, tokens.length - index); width >= 1; width -= 1) {
      if (replacements.some((replacement) => overlaps(replacement.span, [tokens[index].start, tokens[index + width - 1].end]))) {
        continue;
      }
      const windowText = tokens.slice(index, index + width).map((token) => token.text).join(' ');
      const normalizedWindow = normalizeSpoken(windowText);
      if (!normalizedWindow || (width === 1 && STOP_WORDS.has(normalizedWindow))) continue;

      const match = bestMatch(normalizedWindow, usable);
      if (!match) continue;
      const span: [number, number] = [tokens[index].start, tokens[index + width - 1].end];
      replacements.push({ from: text.slice(span[0], span[1]), to: match.term, span });
      index += width - 1;
      break;
    }
  }

  if (!replacements.length) return { raw, normalized: raw, replacements };
  let normalized = '';
  let cursor = 0;
  for (const replacement of replacements.sort((a, b) => a.span[0] - b.span[0])) {
    normalized += raw.slice(cursor, replacement.span[0]);
    normalized += replacement.to;
    cursor = replacement.span[1];
  }
  normalized += raw.slice(cursor);
  return { raw, normalized, replacements };
}

function bestMatch(value: string, lexicon: VoiceVocabEntry[]): VoiceVocabEntry | null {
  let best: { entry: VoiceVocabEntry; score: number } | null = null;
  const valueKey = phoneticKey(value);
  for (const entry of lexicon) {
    for (const spoken of entry.spoken) {
      const normalized = normalizeSpoken(spoken);
      if (!normalized) continue;
      if (normalized === value) return entry;
      if (phoneticKey(normalized) !== valueKey) continue;
      const distance = editDistance(value, normalized);
      const score = distance / Math.max(value.length, normalized.length, 1);
      if (score <= 0.25 && (!best || score < best.score)) best = { entry, score };
    }
  }
  return best?.entry ?? null;
}

function tokenize(text: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  const pattern = /[\p{L}\p{N}_-]+/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

export function spokenForms(term: string): string[] {
  const base = term
    .replace(/\.[^.]+$/, '')
    .replace(/[_./\\-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  const clean = normalizeSpoken(base);
  return [...new Set([term, clean].map(normalizeSpoken).filter(Boolean))];
}

function normalizeSpoken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function overlaps(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

function phoneticKey(value: string): string {
  return normalizeSpoken(value)
    .replace(/[aeiou]/g, '')
    .replace(/(.)\1+/g, '$1')
    .slice(0, 32);
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  const curr = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}
