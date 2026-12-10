/**
 * Reply programs with state (`DIL.useState`): the state lives in Cortex and the
 * program is re-run, by the same safe interpreter, whenever it changes. Handlers
 * are expressions too: `setX`, `() => setX(!x)`, `(v) => setItems(p => …)`.
 */
import { evaluate, reads, type Scope } from './expression';
import { expandStatic } from './program';
import { expressionEnd } from './parse';

export interface Declaration { name: string; setter: string; init: string }
export type Values = Record<string, unknown>;

const STATE = /^\{@body\s+const\s+\[\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\]\s*=\s*DIL\.useState\(([\s\S]*)\)\s*\}$/;

/** Every `{@body const [a, setA] = DIL.useState(init)}` in `code`, with its text range. */
export function declarations(code: string): (Declaration & { from: number; to: number })[] {
  const found: (Declaration & { from: number; to: number })[] = [];
  for (let at = code.indexOf('{@body'); at >= 0; at = code.indexOf('{@body', at + 1)) {
    const end = expressionEnd(code, at);
    if (end < 0) break;
    const match = STATE.exec(code.slice(at, end));
    if (match) found.push({ name: match[1], setter: match[2], init: match[3] || 'undefined', from: at, to: end });
  }
  return found;
}

/** The first values of every state variable; null when an initial value is beyond the interpreter. */
export function initialValues(code: string): Values | null {
  const values: Values = {};
  try {
    for (const item of declarations(code)) values[item.name] = evaluate(item.init, { ...values });
    return values;
  } catch { return null; }
}

/** The program as plain markup for the current `values`, or null when part of it cannot run. */
export function renderProgram(code: string, values: Values): string | null {
  let source = code;
  for (const item of declarations(code).reverse()) {
    source = `${source.slice(0, item.from)}{@body const ${item.name} = ${JSON.stringify(values[item.name] ?? null)}}${source.slice(item.to)}`;
  }
  const markup = expandStatic(source);
  // Attribute values (`onClick={…}`, `image={{…}}`) were already settled; only loose text can be unfinished.
  let withoutHandlers = '';
  for (let cursor = 0; cursor < markup.length;) {
    const at = markup.indexOf('={', cursor);
    const end = at < 0 ? -1 : expressionEnd(markup, at + 1);
    if (end < 0) { withoutHandlers += markup.slice(cursor); break; }
    withoutHandlers += markup.slice(cursor, at + 1);
    cursor = end;
  }
  if (/\{(?:@body|#each|#if|\/each|\/if|:else)/.test(withoutHandlers)) return null;
  // A value that still names state was not understood; printing it would show code.
  const names = declarations(code).map(item => item.name);
  const leftovers = [...withoutHandlers.matchAll(/(?<![\w}\\])\{[^{}\n]*\}/g)].map(match => match[0].slice(1, -1));
  return leftovers.some(text => reads(text, names) || /[A-Za-z_$][\w$.]*\s*\(|=>/.test(text)) ? null : markup;
}

/** Runs one handler (`setX`, `() => setX(1)`, `(v) => setX(v)`) and returns the new values. */
/** Top-level `;` split of a block body, ignoring quoted text and brackets. */
function statements(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') { for (i++; i < body.length && body[i] !== c; i++) if (body[i] === '\\') i++; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ';' && depth === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  parts.push(body.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

/** `v => { setA(v); setB(false) }` becomes `v => [setA(v), setB(false)]`: every call still runs, in order. */
function flattenBlock(source: string): string {
  const match = /^((?:\w+|\([^)]*\))\s*=>\s*)\{([\s\S]*)\}$/.exec(source.trim());
  if (!match) return source;
  const parts = statements(match[2]);
  return parts.length && parts.every(part => /^[\w.$]+\s*\(/.test(part)) ? `${match[1]}[${parts.join(', ')}]` : source;
}

export function runHandler(source: string, argument: unknown, values: Values, code: string): Values {
  const next: Values = { ...values };
  const scope: Scope = { ...values };
  for (const item of declarations(code)) {
    scope[item.setter] = (value: unknown) => {
      next[item.name] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(next[item.name]) : value;
    };
  }
  try {
    const result = evaluate(flattenBlock(source), scope);
    if (typeof result === 'function') (result as (value: unknown) => unknown)(argument);
  } catch { return values; }
  return next;
}
