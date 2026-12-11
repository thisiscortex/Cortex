import { INLINE_TAGS, RAW_CONTENT_TAGS, VOID_TAGS, WRITING } from './tags';
import { canonicalTag, isKnownTag } from './tag-aliases';

export type MarkupAttrs = Record<string, unknown>;
export interface TagToken { start: number; end: number; name: string; attrs: MarkupAttrs; closing: boolean; selfClosing: boolean }
export interface MarkupElement { name: string; attrs: MarkupAttrs; children: MarkupNode[] }
export type MarkupNode = string | MarkupElement;

const MAX_SOURCE = 1_048_576;
const MAX_TAGS = 4096;
const MAX_DEPTH = 32;

/** Cheap gate before any scanning. */
export function mayContainChatGptMarkup(source: string): boolean {
  if (source.includes(':::writing')) return true;
  for (const match of source.matchAll(/<\/?([A-Za-z][A-Za-z0-9-]*)/g)) if (isKnownTag(match[1])) return true;
  return false;
}

/** Fenced blocks, inline code and top-level indented code are never markup. */
function codeRanges(source: string): [number, number][] {
  const ranges: [number, number][] = [];
  let offset = 0;
  let fence: { mark: string; start: number } | null = null;
  let blank = true;
  let indented = false;
  const prose: [number, number][] = [];
  let proseStart = 0;
  for (const line of source.split('\n')) {
    const end = offset + line.length;
    const marker = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence.mark[0] && marker[1].length >= fence.mark.length && !marker[2].trim()) {
        ranges.push([fence.start, end]);
        fence = null;
        proseStart = end;
      }
    } else if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      prose.push([proseStart, offset]);
      fence = { mark: marker[1], start: offset };
    } else {
      indented = /^(?: {4}|\t)/.test(line) && (blank || indented) && !/^\s*<\/?[A-Za-z]/.test(line);
      if (indented) ranges.push([offset, end]);
    }
    blank = !line.trim();
    offset = end + 1;
  }
  if (fence) ranges.push([fence.start, source.length]);
  else prose.push([proseStart, source.length]);
  for (const [from, to] of prose) {
    const ticks = [...source.slice(from, to).matchAll(/`+/g)];
    for (let index = 0; index < ticks.length; index++) {
      const open = ticks[index];
      const close = ticks.findIndex((tick, at) => at > index && tick[0].length === open[0].length);
      if (close < 0 || /\n[ \t]*\n/.test(source.slice(from + open.index, from + ticks[close].index))) continue;
      ranges.push([from + open.index, from + ticks[close].index + open[0].length]);
      index = close;
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

/** Index just past a `{…}` expression, honouring quoted braces. */
export function expressionEnd(source: string, start: number): number {
  let depth = 0;
  let quote = '';
  for (let index = start; index < source.length && index - start < 65_536; index++) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index++;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index + 1;
  }
  return -1;
}

const unescapeAttr = (value: string) => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Returns the tag at `start`, `'partial'` for a tag cut off by the end of text, or null. */
export function readTag(source: string, start: number): TagToken | 'partial' | null {
  // The window must cover the longest registry name (`<Calculator…Widget`, 60 chars) with room to spare.
  const head = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)/.exec(source.slice(start, start + 160));
  if (!head || !isKnownTag(head[2])) return null;
  const closing = head[1] === '/';
  const attrs: MarkupAttrs = {};
  let index = start + head[0].length;
  if (index < source.length && !/[\s/>]/.test(source[index])) return null;
  while (index < source.length) {
    while (/\s/.test(source[index] || '')) index++;
    if (source[index] === '>') return { start, end: index + 1, name: head[2], attrs, closing, selfClosing: false };
    if (source[index] === '/' && source[index + 1] === '>') return { start, end: index + 2, name: head[2], attrs, closing, selfClosing: true };
    if (index >= source.length || (source[index] === '/' && index + 1 >= source.length)) break;
    const name = /^[A-Za-z_:][\w:.-]*/.exec(source.slice(index, index + 80))?.[0];
    if (!name || closing) return null;
    index += name.length;
    while (/\s/.test(source[index] || '')) index++;
    if (source[index] !== '=') { attrs[name] = true; continue; }
    index++;
    while (/\s/.test(source[index] || '')) index++;
    const first = source[index];
    if (first === '"' || first === "'") {
      const end = source.indexOf(first, index + 1);
      if (end < 0) return source.indexOf('\n', index) < 0 ? 'partial' : null;
      attrs[name] = unescapeAttr(source.slice(index + 1, end));
      index = end + 1;
    } else if (first === '{') {
      const end = expressionEnd(source, index);
      if (end < 0) return source.indexOf('\n', index) < 0 ? 'partial' : null;
      const body = source.slice(index + 1, end - 1).trim();
      try { attrs[name] = JSON.parse(body); } catch { attrs[name] = body; }
      index = end;
    } else {
      const value = /^[^\s"'=<>`]+/.exec(source.slice(index, index + 2048))?.[0];
      if (!value) { if (index >= source.length) break; return null; }
      attrs[name] = value.replace(/\/$/, '');
      index += value.replace(/\/$/, '').length;
    }
  }
  return index >= source.length ? 'partial' : null;
}

/** A block tag inside a table row, a link label or foreign HTML stays literal. */
function blockTagIsQuoted(source: string, token: TagToken): boolean {
  const lineStart = source.lastIndexOf('\n', token.start - 1) + 1;
  const before = source.slice(lineStart, token.start);
  if (/^\s*\|/.test(before)) return true;
  if (before.lastIndexOf('[') > before.lastIndexOf(']')) return true;
  const foreign = /<([A-Za-z][A-Za-z0-9-]*)[^<>]*>\s*$/.exec(before);
  return !!foreign && !isKnownTag(foreign[1]);
}

/** The opening and closing lines of writing blocks, as tags. */
function writingTokens(source: string, code: [number, number][]): { tokens: TagToken[]; partialAt: number } {
  const tokens: TagToken[] = [];
  if (!source.includes(':::writing')) return { tokens, partialAt: -1 };
  let open = false;
  for (const match of source.matchAll(/^ {0,3}:::([^\n]*)$/gm)) {
    const start = match.index;
    if (code.some(([from, to]) => from <= start && start < to)) continue;
    const end = start + match[0].length;
    const rest = match[1].trim();
    if (!open && /^writing(?:\{.*\})?$/.test(rest)) {
      const attrs: MarkupAttrs = {};
      for (const [, name, value] of rest.matchAll(/([\w-]+)="((?:[^"\\]|\\.)*)"/g)) attrs[name] = value.replace(/\\(.)/g, '$1');
      tokens.push({ start, end, name: WRITING, attrs, closing: false, selfClosing: false });
      open = true;
    } else if (!open && rest.startsWith('writing{') && end === source.length) {
      return { tokens, partialAt: start };
    } else if (open && !rest) {
      tokens.push({ start, end, name: WRITING, attrs: {}, closing: true, selfClosing: false });
      open = false;
    }
  }
  return { tokens, partialAt: -1 };
}

export function scanTags(source: string): { tokens: TagToken[]; partialAt: number } {
  const tokens: TagToken[] = [];
  const code = codeRanges(source);
  let range = 0;
  let raw: string | null = null;
  for (let at = source.indexOf('<'); at >= 0; at = source.indexOf('<', at + 1)) {
    while (range < code.length && code[range][1] <= at) range++;
    if (range < code.length && code[range][0] <= at) continue;
    if (source[at - 1] === '\\') continue;
    const token = readTag(source, at);
    if (token === 'partial') return { tokens, partialAt: at };
    if (!token || (raw && !(token.closing && token.name === raw))) continue;
    // Inside raw content only its own closer gets here, often right after `<path/>`.
    if (!raw && !INLINE_TAGS.has(canonicalTag(token.name)) && blockTagIsQuoted(source, token)) continue;
    raw = !token.closing && !token.selfClosing && RAW_CONTENT_TAGS.has(token.name) ? token.name : null;
    tokens.push(token);
    if (tokens.length > MAX_TAGS) return { tokens: [], partialAt: -1 };
    at = token.end - 1;
  }
  return { tokens, partialAt: -1 };
}

/**
 * Builds the element tree. A finished reply keeps unmatched tags as text; a
 * streaming one closes them and hides a half-written tag.
 */
export function parseChatGptMarkup(source: string, streaming = false): MarkupNode[] | null {
  if (source.length > MAX_SOURCE || !mayContainChatGptMarkup(source)) return null;
  const tags = scanTags(source);
  const writing = writingTokens(source, codeRanges(source));
  const tokens = [...tags.tokens, ...writing.tokens].sort((a, b) => a.start - b.start);
  const partialAt = Math.max(tags.partialAt, writing.partialAt);
  const text = streaming && partialAt >= 0 ? source.slice(0, partialAt) : source;

  const matched = new Set<TagToken>();
  const open: TagToken[] = [];
  for (const token of tokens) {
    if (token.closing) {
      let index = open.length - 1;
      while (index >= 0 && open[index].name !== token.name) index--;
      if (index < 0) continue;
      matched.add(open[index]);
      matched.add(token);
      open.length = index;
    } else if (token.selfClosing || VOID_TAGS.has(canonicalTag(token.name))) matched.add(token);
    else open.push(token);
    if (open.length > MAX_DEPTH) return null;
  }
  // A reply cut off by ChatGPT leaves an opener alone on its line; draw it anyway.
  const alone = (token: TagToken) => !source.slice(source.lastIndexOf('\n', token.start - 1) + 1, token.start).trim()
    && /^[ \t\r]*(?:\n|$)/.test(source.slice(token.end, token.end + 200));
  for (const token of open) if (streaming || (!INLINE_TAGS.has(canonicalTag(token.name)) && alone(token))) matched.add(token);
  if (!matched.size && !(streaming && partialAt >= 0)) return null;

  const root: MarkupElement = { name: '', attrs: {}, children: [] };
  const stack = [root];
  const sourceNames = new Map<MarkupElement, string>();
  let cursor = 0;
  // A writing block keeps its own source so it can be copied as written.
  const drafts = new Map<MarkupElement, number>();
  const push = (value: string) => { if (value) stack[stack.length - 1].children.push(value); };
  for (const token of tokens) {
    if (!matched.has(token)) continue;
    push(text.slice(cursor, token.start));
    cursor = token.end;
    if (token.closing) {
      let index = stack.length - 1;
      while (index > 0 && sourceNames.get(stack[index]) !== token.name) index--;
      const from = drafts.get(stack[index]);
      if (from !== undefined) stack[index].attrs.body = text.slice(from, token.start).trim();
      drafts.delete(stack[index]);
      if (index > 0) stack.length = index;
      continue;
    }
    const element: MarkupElement = { name: canonicalTag(token.name), attrs: token.attrs, children: [] };
    sourceNames.set(element, token.name);
    stack[stack.length - 1].children.push(element);
    if (!token.selfClosing && !VOID_TAGS.has(canonicalTag(token.name))) stack.push(element);
    if (token.name === WRITING) drafts.set(element, token.end);
  }
  push(text.slice(cursor));
  for (const [element, from] of drafts) element.attrs.body = text.slice(from).trim();
  return root.children;
}
