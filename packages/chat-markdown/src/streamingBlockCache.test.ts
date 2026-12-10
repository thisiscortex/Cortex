// Bun runs the verifier; the application typecheck does not load Bun globals.
const { describe, expect, test } = require('bun:test');
import { createStreamingBlockCache, createStreamingMarkdownRepair } from './streamingBlockCache';
import remend from 'remend';
import { markdownRemend } from './markdownPlugins';
import { splitStreamingMarkdownBlocks } from './splitMarkdownBlocks';
import { benchmarkMessage, markdownFixtures } from '../fixtures/messages';

describe('Windows streaming tokenizer parity', () => {
  test('every fixture prefix matches the uncached parser, including references and unfinished containers', () => {
    const adversarial = [
      ['cross-paragraph-emphasis', '**open\n\nSecond paragraph\n\nThird *paragraph*\n\nclose**'],
      ['cross-paragraph-code', 'A `code\n\nSecond paragraph\n\nThird paragraph\n\nclose`'],
      ['late-reference', '[first][id]\n\nSecond paragraph\n\nThird paragraph\n\n[id]: https://example.com'],
      ['display-math', 'Intro\n\n$$\nx+y\n\nNext\n\n$$\n\nAfter'],
      ['repair-transform', '20~25 and \\*literal\\*\n\nSecond paragraph\n\nThird paragraph\n\nTail'],
      ['lazy-containers', '> quote\n>\n> - one\n>\n>   continuation\n\n- parent\n\n  child\n\n    code\n\nTail'],
    ];
    for (const [name, text] of [...markdownFixtures, ...adversarial]) {
      const split = createStreamingBlockCache();
      const repair = createStreamingMarkdownRepair();
      const splitRepaired = createStreamingBlockCache();
      for (let end = 0; end <= text.length; end++) {
        const input = text.slice(0, end);
        expect(split(input), `${name}/${end}`).toEqual(splitStreamingMarkdownBlocks(input));
        const repaired = repair(input);
        const original = remend(input, markdownRemend);
        expect(repaired, `${name}/repair/${end}`).toBe(original);
        expect(splitRepaired(repaired), `${name}/pipeline/${end}`).toEqual(splitStreamingMarkdownBlocks(original));
      }
    }
  });
  test('long mixed documents match across append, rewind, replacement and independent messages', () => {
    const split = createStreamingBlockCache();
    const other = createStreamingBlockCache();
    const repair = createStreamingMarkdownRepair();
    for (let end = 1; end < benchmarkMessage.length; end += 109) {
      const text = benchmarkMessage.slice(0, end);
      expect(split(text)).toEqual(splitStreamingMarkdownBlocks(text));
      expect(other('A different message\n\n' + text)).toEqual(splitStreamingMarkdownBlocks('A different message\n\n' + text));
      expect(repair(text)).toBe(remend(text, markdownRemend));
    }
    for (const text of [benchmarkMessage, benchmarkMessage.slice(0, 721), '# Replacement\n\n- new', benchmarkMessage + '\n[late]: https://example.com', '']) {
      expect(split(text)).toEqual(splitStreamingMarkdownBlocks(text));
      expect(repair(text)).toBe(remend(text, markdownRemend));
    }
  }, 60_000);
});
