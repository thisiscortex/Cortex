/**
 * The subset of LaTeX that ChatGPT's graph widget plots, compiled to a function
 * of x without `eval`. Anything outside the subset returns null.
 */
type Fn = (x: number) => number;

const FUNCTIONS: Record<string, (value: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, ln: Math.log, log: Math.log10, exp: Math.exp,
};

function tokenize(source: string): string[] | null {
  const cleaned = source.replace(/\\(?:left|right|,|;|!|:| )/g, ' ').replace(/\\(?:cdot|times)/g, '*').replace(/\\div/g, '/')
    .replace(/\\[dt]frac/g, '\\frac').replace(/\{,\}/g, '.');
  const tokens = cleaned.match(/\\[A-Za-z]+|\d+(?:\.\d+)?|\.\d+|\S/g) || [];
  return tokens.length <= 300 ? tokens : null;
}

export function compileLatex(source: string): Fn | null {
  const tokens = tokenize(source);
  if (!tokens?.length) return null;
  let at = 0;
  let bars = 0;
  let depth = 0;
  const fail = (): never => { throw new Error('unsupported'); };
  const expect = (token: string) => { if (tokens[at++] !== token) fail(); };

  const group = (open: string, close: string): Fn => { expect(open); const inner = sum(); expect(close); return inner; };
  const argument = (): Fn => {
    if (tokens[at] === '{') return group('{', '}');
    const token = tokens[at];
    if (/^\d+$/.test(token || '') && token!.length > 1) {
      // `x^23` is x² followed by 3, as in LaTeX.
      tokens.splice(at, 1, token![0], token!.slice(1));
    }
    return primary();
  };

  function primary(): Fn {
    const token = tokens![at];
    if (token === undefined || ++depth > 60) fail();
    try {
      if (/^[\d.]/.test(token!)) { at++; const value = Number(token); return () => value; }
      if (token === 'x') { at++; return x => x; }
      if (token === 'e') { at++; return () => Math.E; }
      if (token === '\\pi') { at++; return () => Math.PI; }
      if (token === '(') return group('(', ')');
      if (token === '[') return group('[', ']');
      if (token === '{') return group('{', '}');
      if (token === '|') { at++; bars++; const inner = sum(); expect('|'); bars--; return x => Math.abs(inner(x)); }
      if (token === '\\frac') { at++; const top = argument(); const bottom = argument(); return x => top(x) / bottom(x); }
      if (token === '\\sqrt') {
        at++;
        const index = tokens![at] === '[' ? group('[', ']') : null;
        const value = argument();
        return index ? x => { const n = index(x); const v = value(x); return v < 0 && n % 2 === 1 ? -((-v) ** (1 / n)) : v ** (1 / n); } : x => Math.sqrt(value(x));
      }
      const name = token!.startsWith('\\') ? token!.slice(1) : '';
      if (!Object.prototype.hasOwnProperty.call(FUNCTIONS, name)) return fail();
      at++;
      const apply = FUNCTIONS[name];
      let power: Fn | null = null;
      if (tokens![at] === '^') { at++; power = argument(); }
      const inner = factor();
      return power ? x => apply(inner(x)) ** power!(x) : x => apply(inner(x));
    } finally { depth--; }
  }

  function factor(): Fn {
    if (tokens![at] === '-') { at++; const value = factor(); return x => -value(x); }
    if (tokens![at] === '+') { at++; return factor(); }
    const base = primary();
    if (tokens![at] !== '^') return base;
    at++;
    const power = tokens![at] === '-' ? factor() : argument();
    return x => base(x) ** power(x);
  }

  function product(): Fn {
    let left = factor();
    for (;;) {
      const token = tokens![at];
      const before = left;
      if (token === '*' || token === '/') {
        at++;
        const right = factor();
        left = token === '*' ? x => before(x) * right(x) : x => before(x) / right(x);
      } else if (token !== undefined && !(token === '|' && bars) && (/^[\d.xe([{|]/.test(token) || token.startsWith('\\'))) {
        const right = factor();
        left = x => before(x) * right(x);
      } else return left;
    }
  }

  function sum(): Fn {
    let left = product();
    while (tokens![at] === '+' || tokens![at] === '-') {
      const sign = tokens![at++];
      const before = left;
      const right = product();
      left = sign === '+' ? x => before(x) + right(x) : x => before(x) - right(x);
    }
    return left;
  }

  try {
    const result = sum();
    return at === tokens.length ? result : null;
  } catch { return null; }
}

/** The x range from restrictions such as `0\le x\le0.13` or `x>1`. */
export function restrictionRange(restrictions: string[]): [number, number] {
  let low = -Infinity;
  let high = Infinity;
  for (const restriction of restrictions.slice(0, 8)) {
    const parts = restriction.split(/(\\leq?(?![a-z])|\\geq?(?![a-z])|\\lt|\\gt|<=|>=|<|>)/);
    for (let at = 1; at < parts.length; at += 2) {
      const rising = /\\l|</.test(parts[at]);
      const [left, right] = [parts[at - 1].trim(), parts[at + 1].trim()];
      const bound = left === 'x' ? compileLatex(right)?.(0) : right === 'x' ? compileLatex(left)?.(0) : undefined;
      if (bound === undefined || !Number.isFinite(bound)) continue;
      if ((left === 'x') === rising) high = Math.min(high, bound);
      else low = Math.max(low, bound);
    }
  }
  return [low, high];
}
