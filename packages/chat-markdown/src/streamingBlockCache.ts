import { splitStreamingMarkdownBlocks } from './splitMarkdownBlocks';
import remend from 'remend';
import { markdownRemend } from './markdownPlugins';

// References may change earlier blocks; HTML and display math carry parser
// state across tokens. Keep their existing whole-document path unchanged.
const WHOLE_DOCUMENT = /^ {0,3}\[[^\]\n]+\]:|<|\$\$/m;
const MAX_CACHED_CHARS = 1_048_576;

/** Per-message tokenizer cache. It never stores or changes transcript text. */
export function createStreamingBlockCache(): (text: string) => string[] {
  let prefix = '';
  let completed: string[] = [];
  return (text) => {
    if (text.length > MAX_CACHED_CHARS || WHOLE_DOCUMENT.test(text)) {
      prefix = ''; completed = [];
      return splitStreamingMarkdownBlocks(text);
    }
    if (!text.startsWith(prefix)) { prefix = ''; completed = []; }
    const blocks = [...completed, ...splitStreamingMarkdownBlocks(text.slice(prefix.length))];
    // Leave both the last content block and its whitespace token reparsable.
    // New list continuations, table delimiters and setext headings may change
    // that tail. Only retain raw blocks that reproduce an exact source prefix.
    const stable = blocks.slice(0, Math.max(0, blocks.length - 2));
    const candidate = stable.join('');
    if (text.startsWith(candidate)) { prefix = candidate; completed = stable; }
    else { prefix = ''; completed = []; }
    return blocks;
  };
}

/** Reuse only complete blocks whose inline repair is already an identity. */
export function createStreamingMarkdownRepair(): (text: string) => string {
  const split = createStreamingBlockCache();
  let prefix = '';
  return (text) => {
    if (text.length > MAX_CACHED_CHARS || WHOLE_DOCUMENT.test(text)) {
      prefix = '';
      return remend(text, markdownRemend);
    }
    if (!text.startsWith(prefix)) prefix = '';
    const candidate = split(text).slice(0, -2).join('');
    if (candidate.startsWith(prefix)) {
      const addition = candidate.slice(prefix.length);
      if (remend(addition, markdownRemend) === addition) prefix = candidate;
    }
    return prefix + remend(text.slice(prefix.length), markdownRemend);
  };
}
