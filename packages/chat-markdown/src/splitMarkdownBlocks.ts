import { parseMarkdownIntoBlocks } from 'streamdown';

const REFERENCE_DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;

/** Reference definitions may change earlier blocks; keep that document together. */
export function splitMarkdownBlocks(text: string): string[] {
  if (REFERENCE_DEFINITION.test(text)) return [text];
  return parseMarkdownIntoBlocks(text);
}

/** Streamdown repairs inline syntax; only withhold the unfinished table row. */
export function splitStreamingMarkdownBlocks(text: string): string[] {
  if (REFERENCE_DEFINITION.test(text)) return [text];
  const blocks = splitMarkdownBlocks(text);
  const last = blocks.length - 1;
  const block = blocks[last];
  if (!block || block.endsWith('\n')) return blocks;
  if (/^(?: {4}|\t| {0,3}(?:[`~]{3}|>|[-+*][ \t]|\d+[.)][ \t]))/.test(block)) return blocks;
  const lines = block.split('\n');
  if (lines.length === 2 && lines[0].includes('|') && /^\s*\|?[\s:|-]*$/.test(lines[1])) {
    const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/);
    const delimiter = cells(lines[1]);
    if (delimiter.length !== cells(lines[0]).length || !delimiter.every(cell => /^\s*:?-+:?\s*$/.test(cell))) {
      blocks[last] = lines[0] + '\n';
    }
  }
  // Restrict to a standalone table, never a fence, nested list or reference doc.
  if (lines.length > 2 && lines[0].includes('|') && /^ {0,3}\|?\s*:?-+:?\s*\|(?:\s*:?-+:?\s*\|?)+\s*$/.test(lines[1])) {
    blocks[last] = lines.slice(0, -1).join('\n') + '\n';
  }
  return blocks;
}
