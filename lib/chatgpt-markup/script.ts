/**
 * Runs the small scoring functions that ChatGPT's calculator widgets use
 * (`const score = (values) => { const a = …; if (…) return {…}; return {…}; }`).
 *
 * Statements are `const`, `if`/`else`, `return` and nested blocks. Every
 * expression goes through the interpreter in expression.ts, so nothing is
 * evaluated with eval or Function and the same step and property limits apply.
 */
import { evaluate, type Scope } from './expression';

interface Fn { params: string[]; body: string }

/** Index just past the bracket that closes the one at `open`, skipping quoted text. */
function close(source: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++;
      continue;
    }
    if (pairs[c]) depth++;
    else if (c === ')' || c === ']' || c === '}') { if (--depth === 0) return i + 1; }
  }
  throw new Error('unbalanced');
}

/** End of the statement that starts at `from`: after its `;` or its closing brace at depth 0. */
function statementEnd(source: string, from: number): number {
  let i = from;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`' || c === '(' || c === '[' || c === '{') {
      if (c === '"' || c === "'" || c === '`') { for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++; i++; continue; }
      if (c === '{' && /(?:^|[\s;{}])(?:if\s*\([^]*?\)|else)\s*$/.test(source.slice(from, i))) return blockOrStatementEnd(source, i);
      i = close(source, i);
      continue;
    }
    if (c === ';') return i + 1;
    i++;
  }
  return source.length;
}

function blockOrStatementEnd(source: string, from: number): number {
  const end = close(source, from);
  const tail = /^\s*else\b/.exec(source.slice(end));
  if (!tail) return end;
  const next = end + tail[0].length;
  const rest = /^\s*/.exec(source.slice(next))![0].length;
  const start = next + rest;
  return source[start] === '{' ? blockOrStatementEnd(source, start) : statementEnd(source, start);
}

type Outcome = { returned: boolean; value?: unknown };

function runBlock(source: string, scope: Scope, budget: { steps: number }): Outcome {
  let at = 0;
  while (at < source.length) {
    while (at < source.length && /[\s;]/.test(source[at])) at++;
    if (at >= source.length) break;
    if (++budget.steps > 5_000) throw new Error('too many statements');
    const end = statementEnd(source, at);
    const text = source.slice(at, end).trim().replace(/;$/, '');
    at = end;
    const done = runStatement(text, scope, budget);
    if (done.returned) return done;
  }
  return { returned: false };
}

function runStatement(text: string, scope: Scope, budget: { steps: number }): Outcome {
  const declaration = /^const\s+([A-Za-z_$][\w$]*)\s*=\s*([^]*)$/.exec(text);
  if (declaration) { scope[declaration[1]] = evaluate(declaration[2], scope); return { returned: false }; }
  const returns = /^return\b\s*([^]*)$/.exec(text);
  if (returns) return { returned: true, value: returns[1] ? evaluate(returns[1], scope) : undefined };
  if (/^if\s*\(/.test(text)) return runIf(text, scope, budget);
  if (text.startsWith('{')) return runBlock(text.slice(1, close(text, 0) - 1), { ...scope } as Scope, budget);
  throw new Error(`unsupported statement: ${text.slice(0, 40)}`);
}

function branch(text: string, scope: Scope, budget: { steps: number }): Outcome {
  const body = text.trim();
  return body.startsWith('{') ? runBlock(body.slice(1, close(body, 0) - 1), { ...scope } as Scope, budget) : runStatement(body.replace(/;$/, ''), scope, budget);
}

function runIf(text: string, scope: Scope, budget: { steps: number }): Outcome {
  const open = text.indexOf('(');
  const stop = close(text, open);
  const condition = text.slice(open + 1, stop - 1);
  const rest = text.slice(stop).trim();
  let thenText = rest;
  let elseText = '';
  if (rest.startsWith('{')) {
    const end = close(rest, 0);
    thenText = rest.slice(0, end);
    elseText = rest.slice(end).trim().replace(/^else\b/, '').trim();
  } else {
    const end = statementEnd(rest, 0);
    thenText = rest.slice(0, end);
    elseText = rest.slice(end).trim().replace(/^else\b/, '').trim();
  }
  if (evaluate(condition, scope)) return branch(thenText, scope, budget);
  return elseText ? (/^if\s*\(/.test(elseText) ? runIf(elseText, scope, budget) : branch(elseText, scope, budget)) : { returned: false };
}

/** The functions declared in `source`, by name (`function f(a) {…}` and `const f = (a) => {…}`). */
function functions(source: string): Record<string, Fn> {
  const found: Record<string, Fn> = {};
  const pattern = /(?:function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{|const\s+([A-Za-z_$][\w$]*)\s*=\s*\(([^)]*)\)\s*=>\s*\{)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    const open = match.index + match[0].length - 1;
    const end = close(source, open);
    found[match[1] || match[3]] = { params: (match[2] ?? match[4]).split(',').map(name => name.trim()).filter(Boolean), body: source.slice(open + 1, end - 1) };
    pattern.lastIndex = end;
  }
  return found;
}

/** Calls the function `name` declared in `source`; null when it is missing or cannot run. */
export function callScript(source: string, name: string, args: unknown[]): unknown {
  try {
    const all = functions(source);
    const target = all[name];
    if (!target) return null;
    const scope: Scope = {};
    for (const [fnName, fn] of Object.entries(all)) {
      if (fnName !== name) scope[fnName] = (...values: unknown[]) => run(fn, values, scope);
    }
    return run(target, args, scope);
  } catch (error) { if (process.env.SCRIPT_DEBUG) console.error(error); return null; }
}

function run(fn: Fn, args: unknown[], outer: Scope): unknown {
  const scope: Scope = { ...outer };
  fn.params.forEach((param, index) => { scope[param] = args[index]; });
  const done = runBlock(fn.body, scope, { steps: 0 });
  return done.returned ? done.value : undefined;
}
