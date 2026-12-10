/**
 * Some replies are small programs: `{@body const …}` state, `{#each}` loops and
 * event handlers that ChatGPT compiles and runs. Cortex does not run reply
 * code freely, so a region whose state and handlers the safe interpreter understands becomes a
 * live `<CortexProgram />`, and any other becomes one `<CortexInteractive />` notice. The
 * static layout around it renders as usual.
 */
import { markMath } from './math';
import { expressionEnd, scanTags } from './parse';
import { expandStatic } from './program';
import { declarations, initialValues, renderProgram } from './state';
import { VOID_TAGS } from './tags';

type Range = [number, number];
const NOTICE = '\n\n<CortexInteractive />\n\n';

/** A region with state becomes a live program when Cortex can run all of it; otherwise a notice. */
function programTag(region: string): string {
  const found = declarations(region);
  // Statements that nothing displays or reacts to have nothing to draw.
  let rest = region;
  for (let at = rest.indexOf('{@body'); at >= 0; at = rest.indexOf('{@body')) {
    const end = expressionEnd(rest, at);
    if (end < 0) break;
    rest = rest.slice(0, at) + rest.slice(end);
  }
  if (!rest.trim()) return '';
  const values = found.length ? initialValues(region) : null;
  if (!values || renderProgram(region, values) === null) return NOTICE;
  return `\n\n<CortexProgram code={${JSON.stringify(region).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')}} />\n\n`;
}

/** `{@body …}` statements and `{#…}…{/…}` blocks. */
function directives(source: string): { ranges: Range[]; names: string[] } {
  const ranges: Range[] = [];
  const names: string[] = [];
  const open: number[] = [];
  const fences = [...source.matchAll(/^[ \t]*(`{3,}|~{3,})[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm)].map(match => [match.index, match.index + match[0].length]);
  let skip = 0;
  for (const match of source.matchAll(/\{([@#/])([a-z]+)/g)) {
    const at = match.index;
    if (at < skip || fences.some(([from, to]) => from <= at && at < to) || source[at - 1] === '`') continue;
    const end = expressionEnd(source, at);
    if (end < 0) continue;
    skip = end;
    if (match[1] === '@') {
      ranges.push([at, end]);
      const declared = /\bconst\s+(\[[^\]]*\]|[A-Za-z_$][\w$]*)/.exec(source.slice(at, end))?.[1] || '';
      names.push(...(declared.match(/[A-Za-z_$][\w$]*/g) || []));
    } else if (!['each', 'if', 'await', 'key'].includes(match[2])) continue;
    else if (match[1] === '#') open.push(at);
    else if (open.length) {
      const from = open.pop()!;
      if (!open.length) ranges.push([from, end]);
    }
  }
  // A block cut off by the end of the reply covers the rest of it.
  if (open.length) ranges.push([open[0], source.length]);
  return { ranges, names };
}

const HOLD = (index: number) => `\uE000${index}\uE001`;

/** Programs already projected hold reply code in an attribute; it must not be read as reply code again. */
export function hideTemplates(input: string): string {
  const text = markMath(input);
  const held: string[] = [];
  let original = '';
  let cursor = 0;
  for (let at = text.indexOf('<CortexProgram '); at >= 0; at = text.indexOf('<CortexProgram ', cursor)) {
    const open = text.indexOf('{', at);
    const end = open < 0 ? -1 : expressionEnd(text, open);
    const close = end < 0 ? -1 : text.indexOf('/>', end);
    if (close < 0) break;
    original += text.slice(cursor, at) + HOLD(held.length);
    held.push(text.slice(at, close + 2));
    cursor = close + 2;
  }
  original += text.slice(cursor);
  const result = hide(original);
  return held.length ? result.replace(/\uE000(\d+)\uE001/g, (_, index) => held[Number(index)]) : result;
}

// `{turn123business4.name}` points into a tool result of an earlier turn that a reply alone does not carry.
const SERVER_VALUE = /\{turn\d+[a-z]+\d+(?:\.[\w$]+|\[\d+\])*\}/g;

function hide(original: string): string {
  const source = expandStatic(original.replace(SERVER_VALUE, (match, at: number) => original[at - 1] === '=' ? '""' : ''), true);
  if (!/\{(?:@body|#each|#if)\b/.test(source)) return source;
  const { ranges, names } = directives(source);
  if (!ranges.length) return source;
  const statements = ranges.filter(([start]) => source.startsWith('{@body', start)).map(range => [...range] as Range);
  const name = names.length ? new RegExp(`(?<![\\w$.])(?:${names.map(item => item.replace(/\$/g, '\\$')).join('|')})(?![\\w$])`) : null;
  // Words inside quoted text ("room" in an image title) are not state reads.
  const reads = (text: string) => !!name && [...text.matchAll(/\{[^{}\n]*\}/g)].some(match => name.test(match[0].replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')));
  // `onClick={()=>GenUI.openUrl("…")}` is only a link, drawn as one; `GenUI.issueNewTurn("…")` is a suggested question, drawn as a chip.
  const link = /\sonClick=\{\(\)\s*=>\s*GenUI\.(?:openUrl|issueNewTurn)\(\s*(?:"[^"]*"|'[^']*')\s*\)\}/g;
  const bound = (text: string) => /\son[A-Z]\w*=\{/.test(text.replace(link, '')) || reads(text);

  // Outermost elements that read state or react to input are part of the program.
  const tokens = scanTags(source).tokens;
  let depth = 0;
  let start = 0;
  for (const token of tokens) {
    const single = token.selfClosing || VOID_TAGS.has(token.name);
    if (single) { if (!depth && bound(source.slice(token.start, token.end))) ranges.push([token.start, token.end]); continue; }
    if (!token.closing) { if (!depth++) start = token.start; }
    else if (depth && !--depth && bound(source.slice(start, token.end))) ranges.push([start, token.end]);
  }

  // A notice cannot sit inside a table: the whole table goes with it.
  const tables: Range[] = [];
  const stack: number[] = [];
  for (const token of tokens) {
    if (token.name !== 'table' || token.selfClosing) continue;
    if (!token.closing) stack.push(token.start);
    else if (stack.length) {
      const from = stack.pop()!;
      if (!stack.length) tables.push([from, token.end]);
    }
  }
  for (const [from, to] of tables) if (ranges.some(([start, end]) => start >= from && end <= to)) ranges.push([from, to]);

  const merged: Range[] = [];
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    // Only blank space or loose state expressions between two regions: one notice.
    if (last && (from <= last[1] || !source.slice(last[1], from).replace(/\{[^{}\n]*\}/g, '').trim())) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  let result = '';
  let cursor = 0;
  for (const [from, to] of merged) {
    // State is declared once at the top of a reply and read by sections further down.
    const prelude = statements.filter(([start, end]) => end <= from).map(([start, end]) => source.slice(start, end)).join('\n');
    result += source.slice(cursor, from) + programTag(prelude ? `${prelude}\n${source.slice(from, to)}` : source.slice(from, to));
    cursor = to;
  }
  return result + source.slice(cursor);
}
