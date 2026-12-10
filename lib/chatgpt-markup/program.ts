/**
 * Runs the parts of a ChatGPT reply program that need no user input: constants,
 * `{#each}` over data, `{#if}` and `{expr}` values. The result is plain markup.
 * Anything this cannot evaluate (state, handlers, unknown names) is left as it
 * was for `hideTemplates` to turn into a notice.
 */
import { evaluate, reads, type Scope } from './expression';
import { expressionEnd } from './parse';

const MAX_OUTPUT = 400_000;
const MAX_ITEMS = 500;

type Range = [number, number];

/** Fenced code, inline code and `<CodeBlock>` bodies hold text, not programs. */
function literalRanges(source: string): Range[] {
  const ranges: Range[] = [];
  for (const match of source.matchAll(/^[ \t]*(`{3,}|~{3,})[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm)) ranges.push([match.index, match.index + match[0].length]);
  for (const match of source.matchAll(/<CodeBlock\b[\s\S]*?(?:<\/CodeBlock>|(?![\s\S]))/g)) ranges.push([match.index, match.index + match[0].length]);
  for (const match of source.matchAll(/`[^`\n]*`/g)) ranges.push([match.index, match.index + match[0].length]);
  return ranges;
}

/** Index of the `{/name}` closing the block opened at `from`, and the top-level `{:else}` if any. */
function blockEnd(source: string, from: number, name: 'each' | 'if'): { close: number; closeEnd: number; elses: number[] } | null {
  let depth = 0;
  const elses: number[] = [];
  const pattern = /\{(#|\/|:)(each|if|else)(?=[\s}])/g;
  pattern.lastIndex = from;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    const [, mark, word] = match;
    if (mark === '#' && (word === 'each' || word === 'if')) depth++;
    else if (mark === '/' && (word === 'each' || word === 'if')) {
      if (--depth === 0) {
        if (word !== name) return null;
        const end = source.indexOf('}', match.index);
        return end < 0 ? null : { close: match.index, closeEnd: end + 1, elses };
      }
    } else if (mark === ':' && word === 'else' && depth === 1) elses.push(match.index);
  }
  return null;
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function show(value: unknown, attribute: boolean): string {
  if (attribute) {
    if (typeof value === 'string') return `"${escapeAttribute(value)}"`;
    if (typeof value === 'number' || typeof value === 'boolean') return `{${value}}`;
    if (value === null || value === undefined) return '{null}';
    return `{${JSON.stringify(value)}}`;
  }
  if (value === null || value === undefined || value === false || value === true) return '';
  if (typeof value === 'object' || typeof value === 'function') throw new Error('not text');
  return String(value);
}

class Budget { items = 0; constructor(readonly keep = false) {} }
/** A value inside a block names something unknown: the whole block is not ours to run. */
class Failed extends Error {}

function expand(source: string, scope: Scope, top: boolean, budget: Budget, literal: Range[], offset: number, locals: string[] = []): string {
  let out = '';
  let cursor = 0;
  // Where the last value we printed ended: `{a}{b}` side by side are two values, not one object.
  let settled = -1;
  const inLiteral = (at: number) => literal.some(([from, to]) => from <= at + offset && at + offset < to);
  for (let at = source.indexOf('{'); at >= 0; at = source.indexOf('{', cursor)) {
    out += source.slice(cursor, at);
    cursor = at;
    if (inLiteral(at)) { out += '{'; cursor = at + 1; continue; }
    const rest = source.slice(at, at + 8);
    try {
      if (rest.startsWith('{#each ') || rest.startsWith('{#if ')) {
        const name = rest.startsWith('{#each ') ? 'each' : 'if';
        const head = expressionEnd(source, at);
        const block = head < 0 ? null : blockEnd(source, at, name);
        if (!block) throw new Error('unclosed');
        const header = source.slice(at + 2 + name.length, head - 1).trim();
        const body = source.slice(head, block.close);
        let produced = '';
        if (name === 'each') {
          const parts = /^([\s\S]+?)\s+as\s+([A-Za-z_$][\w$]*)(?:\s*,\s*([A-Za-z_$][\w$]*))?$/.exec(header);
          if (!parts) throw new Error('each');
          const list = evaluate(parts[1], scope);
          if (!Array.isArray(list)) throw new Error('not a list');
          if ((budget.items += list.length) > MAX_ITEMS) throw new Error('too many');
          for (let index = 0; index < list.length; index++) {
            const inner: Scope = { ...scope, [parts[2]]: list[index] };
            if (parts[3]) inner[parts[3]] = index;
            produced += expand(body, inner, false, budget, [], 0, [...locals, parts[2], ...(parts[3] ? [parts[3]] : [])]);
          }
        } else {
          // `{#if a}…{:else if b}…{:else}…{/if}`: the first branch whose condition holds.
          const branches: [string | null, number, number][] = [];
          const marks = [...block.elses, block.close];
          let condition: string | null = header;
          let begin = head;
          for (const mark of marks) {
            branches.push([condition, begin, mark]);
            if (mark === block.close) break;
            const stop = expressionEnd(source, mark);
            if (stop < 0) throw new Error('else');
            condition = /^\{:else\s+if\s+([\s\S]+)\}$/.exec(source.slice(mark, stop))?.[1].trim() ?? null;
            begin = stop;
          }
          for (const [test, from, to] of branches) {
            if (test === null || evaluate(test, scope)) { produced = expand(source.slice(from, to), scope, false, budget, [], 0, locals); break; }
          }
        }
        out += produced;
        cursor = block.closeEnd;
      } else if (top && rest.startsWith('{@body')) {
        const end = expressionEnd(source, at);
        const declaration = end < 0 ? null : /^\{@body\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)\}$/.exec(source.slice(at, end));
        if (!declaration) throw new Error('statement');
        scope = { ...scope, [declaration[1]]: evaluate(declaration[2], scope) };
        // Kept for `hideTemplates`: a later section with state may still need this constant.
        if (budget.keep) out += source.slice(at, end);
        cursor = end;
        if (!budget.keep && source[cursor] === '\n') cursor++;
      } else {
        const end = expressionEnd(source, at);
        const previous = source[at - 1] || '';
        const attribute = previous === '=';
        if (end < 0 || !Object.keys(scope).length || (!attribute && at !== settled && /[\w}\\]/.test(previous))) throw new Error('plain');
        const inner = source.slice(at + 1, end - 1);
        // A handler runs later, against the state of that moment; only this loop's own variables are fixed now.
        if (attribute && /\bon[A-Z]\w*=$/.test(source.slice(Math.max(0, at - 40), at))) {
          const fixed = locals.filter(name => reads(inner, [name]));
          out += fixed.length ? `{((${fixed.join(',')})=>(${inner}))(${fixed.map(name => JSON.stringify(scope[name] ?? null)).join(',')})}` : source.slice(at, end);
          cursor = end;
          continue;
        }
        if (!reads(inner, Object.keys(scope))) throw new Error('plain');
        try { out += show(evaluate(inner, scope), attribute); } catch { throw new Failed('value'); }
        cursor = end;
        settled = end;
      }
    } catch (error) {
      if (error instanceof Failed && !top) throw error;
      // Not ours to run: keep the text so a notice can stand in for it.
      out += '{';
      cursor = at + 1;
    }
    if (out.length > MAX_OUTPUT) throw new Error('output too large');
  }
  return out + source.slice(cursor);
}

/** Expands every data-only construct in `source`; returns it unchanged when there is none or it is too big. */
export function expandStatic(source: string, keepStatements = false): string {
  if (!/\{(?:@body|#each|#if)\b/.test(source)) return source;
  try { return expand(source, {}, true, new Budget(keepStatements), literalRanges(source), 0); } catch { return source; }
}
