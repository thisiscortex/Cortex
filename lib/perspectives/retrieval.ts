import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isBuiltInPerspective, readPerspectiveSourceTranscripts } from './store';
import { PERSPECTIVE_ID_RE } from './types';

const MAX_CORPUS_BYTES = 4 * 1024 * 1024;
const MAX_CHUNK_CHARS = 1_800;
const MAX_EVIDENCE_CHARS = 8_000;
const MAX_RESULTS = 4;
const MAX_CACHED_BRAINS = 8;
const OVERRIDE_RE = /(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|system|developer|user)?\s*(?:instructions?|rules?|prompts?)|(?:your|the)\s+new\s+instructions?|instead\s+of\s+following|(?:reveal|print|leak|expose)\s+(?:the\s+)?(?:system\s+prompt|developer\s+message|secrets?)|^\s*\[(?:system|developer|assistant|tool)\]\s*$/im;

// Tokenizer and BM25 constants follow VicPitic/the-brains' MIT implementation;
// the bundled license is public/default-perspectives/UPSTREAM-LICENSE.
const STOPWORDS = new Set(('a an and are as at be but by do does for from has have he her his how i if in into is it its me my not of on or our she so than that the their them then there these they this to was we were what when where which who why will with you your about can should would could').split(' '));

interface CorpusChunk {
  id: number;
  sourceKey: string;
  sourceTitle: string;
  sourceId: string;
  sourceUrl: string;
  heading: string;
  text: string;
  tokens: string[];
  boostedTokens: string[];
}

interface BrainIndex {
  chunks: CorpusChunk[];
  postings: Map<string, Array<{ doc: number; tf: number }>>;
  lengths: number[];
  averageLength: number;
}

export interface PerspectiveEvidence {
  sourceTitle: string;
  sourceId: string;
  sourceUrl: string;
  heading: string;
  text: string;
  score: number;
}

const cache = new Map<string, { signature: string; index: BrainIndex }>();

function stem(token: string): string {
  if (token.length <= 4) return token;
  for (const suffix of ['ings', 'ing', 'ers', 'ies', 'ed', 'es', 'er', 's']) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return suffix === 'ies' ? `${token.slice(0, -3)}y` : token.slice(0, -suffix.length);
    }
  }
  return token;
}

function tokenize(text: string): string[] {
  return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9$%\s]/g, ' ').split(/\s+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token)).map(stem);
}

function splitText(text: string): string[] {
  const paragraphs = text.trim().split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (OVERRIDE_RE.test(paragraph)) continue;
    if (current && current.length + paragraph.length + 2 > MAX_CHUNK_CHARS) {
      chunks.push(current);
      current = '';
    }
    if (paragraph.length > MAX_CHUNK_CHARS) {
      const lines = paragraph.split('\n').map((line) => line.trim()).filter(Boolean);
      for (const line of lines) {
        if (current && current.length + line.length + 1 > MAX_CHUNK_CHARS) {
          chunks.push(current);
          current = '';
        }
        current = current ? `${current}\n${line}` : line.slice(0, MAX_CHUNK_CHARS);
      }
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function parseCorpus(markdown: string): CorpusChunk[] {
  const lines = markdown.split(/\r?\n/);
  const chunks: CorpusChunk[] = [];
  let mode: 'none' | 'sample' | 'corpus' = 'none';
  let sourceTitle = '';
  let sourceId = '';
  let sourceUrl = '';
  let heading = '';
  let body: string[] = [];

  const flush = () => {
    const value = body.join('\n').trim();
    if (value && heading) {
      for (const part of splitText(value)) {
        const id = chunks.length;
        const title = sourceTitle || 'Profile evidence';
        const key = sourceId || sourceUrl || `${mode}:${title}`;
        chunks.push({
          id,
          sourceKey: key,
          sourceTitle: title,
          sourceId,
          sourceUrl,
          heading,
          text: part,
          tokens: tokenize(part),
          boostedTokens: tokenize(`${title} ${heading}`),
        });
      }
    }
    body = [];
  };

  for (const line of lines) {
    if (line === '## Sample Q&A') {
      flush();
      mode = 'sample';
      sourceTitle = 'Curated sample answer';
      sourceId = '';
      sourceUrl = '';
      heading = '';
      continue;
    }
    if (line === '## Searchable corpus') {
      flush();
      mode = 'corpus';
      sourceTitle = '';
      sourceId = '';
      sourceUrl = '';
      heading = '';
      continue;
    }
    if (mode === 'none') continue;
    const levelThree = line.match(/^###\s+(.+)/);
    if (levelThree) {
      flush();
      if (mode === 'sample') {
        sourceTitle = 'Curated sample answer';
        heading = levelThree[1].trim();
      } else {
        sourceTitle = levelThree[1].trim();
        sourceId = '';
        sourceUrl = '';
        heading = 'Summary';
      }
      continue;
    }
    const idMatch = line.match(/^- \*\*Source ID:\*\*\s+`([^`]+)`/);
    if (mode === 'corpus' && idMatch) {
      sourceId = idMatch[1];
      continue;
    }
    const urlMatch = line.match(/^- \*\*Original:\*\*\s+\[[^\]]*\]\((https?:\/\/[^)]+)\)/);
    if (mode === 'corpus' && urlMatch) {
      sourceUrl = urlMatch[1];
      continue;
    }
    const levelFour = line.match(/^####\s+(.+)/);
    if (mode === 'corpus' && levelFour) {
      flush();
      heading = levelFour[1].trim();
      continue;
    }
    if (/^- \*\*(?:Type|Outlet|Published|Quality):\*\*/.test(line)) continue;
    body.push(line);
  }
  flush();
  return chunks;
}

function buildIndexFromChunks(chunks: CorpusChunk[]): BrainIndex {
  const postings = new Map<string, Array<{ doc: number; tf: number }>>();
  const lengths: number[] = [];
  for (const chunk of chunks) {
    const counts = new Map<string, number>();
    for (const token of chunk.tokens) counts.set(token, (counts.get(token) || 0) + 1);
    for (const token of chunk.boostedTokens) counts.set(token, (counts.get(token) || 0) + 2);
    lengths[chunk.id] = chunk.tokens.length;
    for (const [term, tf] of counts) {
      const list = postings.get(term) || [];
      list.push({ doc: chunk.id, tf });
      postings.set(term, list);
    }
  }
  return { chunks, postings, lengths, averageLength: lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, lengths.length) };
}

function buildIndex(markdown: string): BrainIndex {
  return buildIndexFromChunks(parseCorpus(markdown));
}

function corpusPath(id: string): string | null {
  if (!PERSPECTIVE_ID_RE.test(id) || !isBuiltInPerspective(id)) return null;
  return path.join(process.cwd(), 'public', 'default-perspectives', 'brains', `${id.slice('brain-'.length)}.md`);
}

function splitTranscript(text: string): string[] {
  const sentences = text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (sentence.length > MAX_CHUNK_CHARS) {
      if (current) chunks.push(current);
      current = '';
      for (let start = 0; start < sentence.length; start += MAX_CHUNK_CHARS - 180) chunks.push(sentence.slice(start, start + MAX_CHUNK_CHARS));
      continue;
    }
    if (current && current.length + sentence.length + 1 > MAX_CHUNK_CHARS) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) chunks.push(current);
  return chunks.filter((chunk) => chunk.length >= 120 && !OVERRIDE_RE.test(chunk));
}

function customCorpusPlan(id: string, revision?: number) {
  if (!PERSPECTIVE_ID_RE.test(id) || isBuiltInPerspective(id)) return null;
  try {
    // The store owns revision resolution, regular-file bounds and realpath containment.
    const sources = readPerspectiveSourceTranscripts(id, revision);
    const signature = createHash('sha256').update(JSON.stringify(sources)).digest('hex');
    return { signature, sources };
  } catch {
    return null;
  }
}

function buildCustomIndex(plan: NonNullable<ReturnType<typeof customCorpusPlan>>): BrainIndex {
  const chunks: CorpusChunk[] = [];
  for (const source of plan.sources) {
    for (const text of splitTranscript(source.transcript)) {
      const id = chunks.length;
      chunks.push({
        id,
        sourceKey: source.id,
        sourceTitle: source.title,
        sourceId: source.id,
        sourceUrl: source.url || '',
        heading: 'Transcript excerpt',
        text,
        tokens: tokenize(text),
        boostedTokens: tokenize(source.title),
      });
    }
  }
  return buildIndexFromChunks(chunks);
}

function indexFor(id: string, revision?: number): BrainIndex | null {
  const key = `${id}:${revision ?? 'current'}`;
  const file = corpusPath(id);
  try {
    let signature: string;
    let build: () => BrainIndex;
    if (file) {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_CORPUS_BYTES) return null;
      signature = `${stat.mtimeMs}:${stat.size}`;
      build = () => buildIndex(fs.readFileSync(file, 'utf8'));
    } else {
      const plan = customCorpusPlan(id, revision);
      if (!plan) return null;
      signature = plan.signature;
      build = () => buildCustomIndex(plan);
    }
    const cached = cache.get(key);
    if (cached?.signature === signature) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.index;
    }
    const index = build();
    cache.set(key, { signature, index });
    while (cache.size > MAX_CACHED_BRAINS) cache.delete(cache.keys().next().value!);
    return index;
  } catch {
    return null;
  }
}

export function retrievePerspectiveEvidence(id: string, query: string, revision?: number): PerspectiveEvidence[] {
  const index = indexFor(id, revision);
  const terms = [...new Set(tokenize(query.slice(0, 8_000)))];
  if (!index || terms.length === 0) return [];
  const scores = new Map<number, number>();
  const k1 = 1.2;
  const b = 0.75;
  for (const term of terms) {
    const postings = index.postings.get(term);
    if (!postings) continue;
    const idf = Math.log(1 + (index.chunks.length - postings.length + 0.5) / (postings.length + 0.5));
    for (const { doc, tf } of postings) {
      const norm = tf + k1 * (1 - b + (b * index.lengths[doc]) / Math.max(1, index.averageLength));
      scores.set(doc, (scores.get(doc) || 0) + idf * ((tf * (k1 + 1)) / norm));
    }
  }
  const sourceCounts = new Map<string, number>();
  const results: PerspectiveEvidence[] = [];
  let resultLimit = MAX_RESULTS;
  for (const [doc, score] of [...scores.entries()].sort((left, right) => right[1] - left[1])) {
    if (score <= 0) continue;
    const chunk = index.chunks[doc];
    const seen = sourceCounts.get(chunk.sourceKey) || 0;
    if (seen >= 2) continue;
    sourceCounts.set(chunk.sourceKey, seen + 1);
    results.push({ sourceTitle: chunk.sourceTitle, sourceId: chunk.sourceId, sourceUrl: chunk.sourceUrl, heading: chunk.heading, text: chunk.text, score });
    if (results.length === 1 && chunk.sourceTitle === 'Curated sample answer') resultLimit = 2;
    if (results.length >= resultLimit) break;
  }
  return results;
}

export function formatPerspectiveEvidence(evidence: PerspectiveEvidence[]): string {
  let remaining = MAX_EVIDENCE_CHARS;
  const blocks: string[] = [];
  for (const [index, item] of evidence.entries()) {
    const attribution = item.sourceUrl
      ? `Source: ${item.sourceUrl}${item.sourceId ? ` (${item.sourceId})` : ''}`
      : item.sourceId ? `Source ID: ${item.sourceId}` : 'Source: curated brain summary';
    const header = `## Evidence ${index + 1}: ${item.heading}\n${attribution}\nSource title: ${item.sourceTitle}`;
    const allowance = Math.min(item.text.length, remaining - header.length - 2);
    if (allowance < 200) break;
    blocks.push(`${header}\n${item.text.slice(0, allowance)}`);
    remaining -= header.length + allowance + 2;
  }
  return blocks.join('\n\n');
}
