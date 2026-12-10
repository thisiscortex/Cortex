/**
 * A small interpreter for the JavaScript expressions in ChatGPT replies
 * (`{p[0] + 1}`, `{i === 0 ? "a" : "b"}`, `items.map(x => x.v)`).
 *
 * It never uses eval or Function: only literals, operators, member reads, a
 * short list of pure methods and arrow functions are understood, everything
 * else throws. Property names that reach the prototype chain are refused and a
 * step budget stops runaway work.
 */

type Value = unknown;
export type Scope = Record<string, Value>;

type Token = { t: 'num' | 'str' | 'tpl' | 'id' | 'op'; v: string; parts?: string[] };

const OPS = ['===', '!==', '**', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '...', '+', '-', '*', '/', '%', '<', '>', '!', '?', ':', '(', ')', '[', ']', '{', '}', ',', '.'];
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_STEPS = 200_000;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    const number = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(source.slice(i));
    if (number) { tokens.push({ t: 'num', v: number[0] }); i += number[0].length; continue; }
    if (/[\p{L}_$]/u.test(c)) {
      const id = /^[\p{L}\p{N}_$]+/u.exec(source.slice(i))![0];
      tokens.push({ t: 'id', v: id });
      i += id.length;
      continue;
    }
    if (c === '"' || c === "'") {
      let out = '';
      i++;
      while (i < source.length && source[i] !== c) {
        if (source[i] === '\\') {
          const next = source[++i];
          out += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'u' ? String.fromCharCode(parseInt(source.slice(i + 1, i + 5), 16)) : next;
          if (next === 'u') i += 4;
        } else out += source[i];
        i++;
      }
      if (source[i] !== c) throw new Error('unterminated string');
      i++;
      tokens.push({ t: 'str', v: out });
      continue;
    }
    if (c === '`') {
      const parts: string[] = [];
      let text = '';
      i++;
      while (i < source.length && source[i] !== '`') {
        if (source[i] === '\\') { text += source[i + 1] === 'n' ? '\n' : source[i + 1]; i += 2; continue; }
        if (source[i] === '$' && source[i + 1] === '{') {
          let depth = 0;
          let j = i + 1;
          for (; j < source.length; j++) { if (source[j] === '{') depth++; else if (source[j] === '}' && --depth === 0) break; }
          if (j >= source.length) throw new Error('unterminated template');
          parts.push(text, source.slice(i + 2, j));
          text = '';
          i = j + 1;
          continue;
        }
        text += source[i++];
      }
      if (source[i] !== '`') throw new Error('unterminated template');
      i++;
      parts.push(text);
      tokens.push({ t: 'tpl', v: '', parts });
      continue;
    }
    const op = OPS.find(candidate => source.startsWith(candidate, i));
    if (!op) throw new Error(`unexpected ${c}`);
    tokens.push({ t: 'op', v: op });
    i += op.length;
  }
  return tokens;
}

type Node =
  | { k: 'lit'; v: Value }
  | { k: 'id'; n: string }
  | { k: 'arr'; items: Node[] }
  | { k: 'spread'; e: Node }
  | { k: 'obj'; props: [string, Node][] }
  | { k: 'tpl'; parts: (string | Node)[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'cond'; c: Node; a: Node; b: Node }
  | { k: 'mem'; o: Node; p: Node; opt: boolean }
  | { k: 'call'; f: Node; args: Node[] }
  | { k: 'fn'; params: string[]; body: Node };

const PRECEDENCE: Record<string, number> = { '??': 1, '||': 2, '&&': 3, '==': 4, '!=': 4, '===': 4, '!==': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '**': 8 };

class Parser {
  private at = 0;
  constructor(private readonly tokens: Token[]) {}
  private peek(offset = 0) { return this.tokens[this.at + offset]; }
  private isOp(value: string, offset = 0) { const token = this.peek(offset); return token?.t === 'op' && token.v === value; }
  private eat(value: string) { if (!this.isOp(value)) throw new Error(`expected ${value}`); this.at++; }

  parse(): Node {
    const node = this.ternary();
    if (this.at < this.tokens.length) throw new Error('trailing input');
    return node;
  }

  private ternary(): Node {
    const arrow = this.arrow();
    if (arrow) return arrow;
    const c = this.binary(0);
    if (!this.isOp('?')) return c;
    this.at++;
    const a = this.ternary();
    this.eat(':');
    return { k: 'cond', c, a, b: this.ternary() };
  }

  private arrow(): Node | null {
    const first = this.peek();
    if (first?.t === 'id' && this.isOp('=>', 1)) { this.at += 2; return { k: 'fn', params: [first.v], body: this.ternary() }; }
    if (!this.isOp('(')) return null;
    let depth = 0;
    let end = this.at;
    for (; end < this.tokens.length; end++) {
      if (this.isOpAt(end, '(')) depth++;
      else if (this.isOpAt(end, ')') && --depth === 0) break;
    }
    if (!this.isOpAt(end + 1, '=>')) return null;
    const params: string[] = [];
    for (let i = this.at + 1; i < end; i++) {
      const token = this.tokens[i];
      if (token.t === 'id') params.push(token.v);
      else if (!(token.t === 'op' && token.v === ',')) throw new Error('unsupported parameter');
    }
    this.at = end + 2;
    return { k: 'fn', params, body: this.ternary() };
  }

  private isOpAt(index: number, value: string) { const token = this.tokens[index]; return token?.t === 'op' && token.v === value; }

  private binary(min: number): Node {
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      const level = token?.t === 'op' ? PRECEDENCE[token.v] : undefined;
      if (level === undefined || level < min) return left;
      this.at++;
      // `**` is right associative.
      const right = this.binary(token.v === '**' ? level : level + 1);
      left = { k: 'bin', op: token.v, a: left, b: right };
    }
  }

  private unary(): Node {
    const token = this.peek();
    if (token?.t === 'op' && (token.v === '-' || token.v === '+' || token.v === '!')) { this.at++; return { k: 'un', op: token.v, a: this.unary() }; }
    if (token?.t === 'id' && token.v === 'typeof') { this.at++; return { k: 'un', op: 'typeof', a: this.unary() }; }
    return this.postfix();
  }

  private postfix(): Node {
    let node = this.primary();
    for (;;) {
      if (this.isOp('.') || this.isOp('?.')) {
        const opt = this.isOp('?.');
        this.at++;
        if (opt && this.isOp('(')) { node = this.call(node); continue; }
        if (opt && this.isOp('[')) { this.at++; const p = this.ternary(); this.eat(']'); node = { k: 'mem', o: node, p, opt }; continue; }
        const name = this.peek();
        if (name?.t !== 'id') throw new Error('expected property');
        this.at++;
        node = { k: 'mem', o: node, p: { k: 'lit', v: name.v }, opt };
      } else if (this.isOp('[')) {
        this.at++;
        const p = this.ternary();
        this.eat(']');
        node = { k: 'mem', o: node, p, opt: false };
      } else if (this.isOp('(')) node = this.call(node);
      else return node;
    }
  }

  private call(f: Node): Node {
    this.eat('(');
    const args: Node[] = [];
    while (!this.isOp(')')) {
      args.push(this.ternary());
      if (!this.isOp(')')) this.eat(',');
    }
    this.eat(')');
    return { k: 'call', f, args };
  }

  private primary(): Node {
    const token = this.peek();
    if (!token) throw new Error('unexpected end');
    this.at++;
    if (token.t === 'num') return { k: 'lit', v: Number(token.v) };
    if (token.t === 'str') return { k: 'lit', v: token.v };
    if (token.t === 'tpl') {
      const parts = token.parts!.map((part, index) => index % 2 ? new Parser(tokenize(part)).parse() : part);
      return { k: 'tpl', parts };
    }
    if (token.t === 'id') {
      if (token.v === 'true') return { k: 'lit', v: true };
      if (token.v === 'false') return { k: 'lit', v: false };
      if (token.v === 'null') return { k: 'lit', v: null };
      if (token.v === 'undefined') return { k: 'lit', v: undefined };
      return { k: 'id', n: token.v };
    }
    if (token.v === '(') { const node = this.ternary(); this.eat(')'); return node; }
    if (token.v === '[') {
      const items: Node[] = [];
      while (!this.isOp(']')) {
        if (this.isOp('...')) { this.at++; items.push({ k: 'spread', e: this.ternary() }); if (!this.isOp(']')) this.eat(','); continue; }
        items.push(this.ternary());
        if (!this.isOp(']')) this.eat(',');
      }
      this.eat(']');
      return { k: 'arr', items };
    }
    if (token.v === '{') {
      const props: [string, Node][] = [];
      while (!this.isOp('}')) {
        if (this.isOp('...')) { this.at++; props.push(['...', this.ternary()]); if (!this.isOp('}')) this.eat(','); continue; }
        const key = this.peek();
        if (key?.t !== 'id' && key?.t !== 'str' && key?.t !== 'num') throw new Error('expected key');
        this.at++;
        if (this.isOp(':')) { this.at++; props.push([key.v, this.ternary()]); }
        else if (key.t === 'id') props.push([key.v, { k: 'id', n: key.v }]);
        else throw new Error('expected :');
        if (!this.isOp('}')) this.eat(',');
      }
      this.eat('}');
      return { k: 'obj', props };
    }
    throw new Error(`unexpected ${token.v}`);
  }
}

const NUMBER_FORMAT = (locale: unknown, options: unknown) => (value: number) => new Intl.NumberFormat(typeof locale === 'string' ? locale : 'en-US', options && typeof options === 'object' ? options as Intl.NumberFormatOptions : undefined).format(value);

const GLOBALS: Scope = {
  Math: Object.fromEntries(['abs', 'ceil', 'floor', 'round', 'max', 'min', 'pow', 'sqrt', 'sin', 'cos', 'tan', 'log', 'exp', 'sign', 'trunc', 'PI', 'E'].map(name => [name, (Math as unknown as Scope)[name]])),
  Number: Object.assign((value: unknown) => Number(value), { isFinite: Number.isFinite, isInteger: Number.isInteger }),
  String: (value: unknown) => String(value),
  Boolean: (value: unknown) => Boolean(value),
  parseInt: (value: unknown, radix?: number) => parseInt(String(value), radix),
  parseFloat: (value: unknown) => parseFloat(String(value)),
  Array: { isArray: Array.isArray, from: (value: unknown) => Array.isArray(value) ? [...value] : [] },
  JSON: { stringify: (value: unknown) => JSON.stringify(value) },
  Infinity, NaN,
};

/** Methods that only read their receiver. */
const METHODS: Record<string, (receiver: any, args: unknown[]) => unknown> = {
  toFixed: (r, [digits]) => Number(r).toFixed(Math.min(Math.max(Number(digits) || 0, 0), 20)),
  toString: (r: unknown) => String(r),
  toLocaleString: (r: unknown, [locale, options]: unknown[]) => NUMBER_FORMAT(locale, options)(Number(r)),
  join: (r, [sep]) => (r as unknown[]).join(sep === undefined ? ',' : String(sep)),
  slice: (r, [from, to]) => r.slice(from as number, to as number),
  includes: (r, [value]) => r.includes(value),
  indexOf: (r, [value]) => r.indexOf(value),
  concat: (r, args) => r.concat(...args),
  reverse: r => [...r].reverse(),
  toUpperCase: r => String(r).toUpperCase(),
  toLowerCase: r => String(r).toLowerCase(),
  trim: r => String(r).trim(),
  padStart: (r, [length, fill]) => String(r).padStart(Math.min(Number(length) || 0, 200), fill === undefined ? ' ' : String(fill)),
  padEnd: (r, [length, fill]) => String(r).padEnd(Math.min(Number(length) || 0, 200), fill === undefined ? ' ' : String(fill)),
  split: (r, [sep]) => String(r).split(String(sep)),
  replace: (r, [from, to]) => String(r).replace(String(from), String(to)),
  at: (r, [index]) => r.at(Number(index)),
};
/** Methods that call back into an arrow function. */
const HIGHER: Record<string, (receiver: unknown[], fn: (...args: unknown[]) => unknown, args: unknown[]) => unknown> = {
  map: (r, fn) => r.map((item, index) => fn(item, index)),
  filter: (r, fn) => r.filter((item, index) => fn(item, index)),
  find: (r, fn) => r.find((item, index) => fn(item, index)),
  some: (r, fn) => r.some((item, index) => fn(item, index)),
  every: (r, fn) => r.every((item, index) => fn(item, index)),
  reduce: (r, fn, [initial]) => initial === undefined ? r.reduce((total, item, index) => fn(total, item, index)) : r.reduce((total, item, index) => fn(total, item, index), initial),
};

class Run {
  steps = 0;
  constructor(private readonly globals: Scope) {}

  read(object: unknown, key: unknown, optional: boolean): unknown {
    if (object === null || object === undefined) { if (optional) return undefined; throw new Error('read of nothing'); }
    const name = typeof key === 'number' ? key : String(key);
    if (typeof name === 'string' && FORBIDDEN.has(name)) throw new Error('forbidden property');
    if (typeof object === 'string' || Array.isArray(object)) {
      if (name === 'length' || typeof name === 'number' || /^\d+$/.test(name)) return (object as any)[name];
      return undefined;
    }
    if (typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, name)) return (object as Scope)[name as string];
    return undefined;
  }

  eval(node: Node, scope: Scope): unknown {
    if (++this.steps > MAX_STEPS) throw new Error('too much work');
    switch (node.k) {
      case 'lit': return node.v;
      case 'id':
        if (Object.prototype.hasOwnProperty.call(scope, node.n)) return scope[node.n];
        if (Object.prototype.hasOwnProperty.call(this.globals, node.n)) return this.globals[node.n];
        throw new Error(`unknown ${node.n}`);
      case 'arr': return node.items.flatMap(item => {
        if (item.k !== 'spread') return [this.eval(item, scope)];
        const list = this.eval(item.e, scope);
        if (!Array.isArray(list) || list.length > 5000) throw new Error('spread of a non-list');
        return list;
      });
      case 'spread': throw new Error('stray spread');
      case 'obj': {
        const result: Scope = {};
        for (const [key, value] of node.props) {
          const evaluated = this.eval(value, scope);
          if (key !== '...') { if (FORBIDDEN.has(key)) throw new Error('forbidden property'); result[key] = evaluated; continue; }
          if (evaluated && typeof evaluated === 'object' && !Array.isArray(evaluated)) {
            for (const [inner, innerValue] of Object.entries(evaluated)) if (!FORBIDDEN.has(inner)) result[inner] = innerValue;
          } else if (evaluated !== null && evaluated !== undefined) throw new Error('spread of a non-object');
        }
        return result;
      }
      case 'tpl': return node.parts.map(part => typeof part === 'string' ? part : String(this.eval(part, scope))).join('');
      case 'un': {
        const value = this.eval(node.a, scope);
        return node.op === '-' ? -(value as number) : node.op === '+' ? +(value as number) : node.op === '!' ? !value : typeof value;
      }
      case 'bin': return this.binary(node, scope);
      case 'cond': return this.eval(node.c, scope) ? this.eval(node.a, scope) : this.eval(node.b, scope);
      case 'mem': return this.read(this.eval(node.o, scope), this.eval(node.p, scope), node.opt);
      case 'fn': return (...args: unknown[]) => this.eval(node.body, { ...scope, ...Object.fromEntries(node.params.map((param, index) => [param, args[index]])) });
      case 'call': return this.call(node, scope);
    }
  }

  private binary(node: Extract<Node, { k: 'bin' }>, scope: Scope): unknown {
    if (node.op === '&&') { const a = this.eval(node.a, scope); return a ? this.eval(node.b, scope) : a; }
    if (node.op === '||') { const a = this.eval(node.a, scope); return a ? a : this.eval(node.b, scope); }
    if (node.op === '??') { const a = this.eval(node.a, scope); return a ?? this.eval(node.b, scope); }
    const a = this.eval(node.a, scope) as any;
    const b = this.eval(node.b, scope) as any;
    switch (node.op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      case '%': return a % b;
      case '**': return a ** b;
      case '<': return a < b;
      case '>': return a > b;
      case '<=': return a <= b;
      case '>=': return a >= b;
      case '==': return a == b; // eslint-disable-line eqeqeq
      case '!=': return a != b; // eslint-disable-line eqeqeq
      case '===': return a === b;
      default: return a !== b;
    }
  }

  private call(node: Extract<Node, { k: 'call' }>, scope: Scope): unknown {
    const args = node.args.map(arg => this.eval(arg, scope));
    if (node.f.k === 'mem') {
      const receiver = this.eval(node.f.o, scope);
      const name = String(this.eval(node.f.p, scope));
      if (receiver === null || receiver === undefined) { if (node.f.opt) return undefined; throw new Error('call on nothing'); }
      if (Array.isArray(receiver) && HIGHER[name] && typeof args[0] === 'function') return HIGHER[name](receiver, args[0] as (...a: unknown[]) => unknown, args.slice(1));
      const own = (typeof receiver === 'object' || typeof receiver === 'function') && !Array.isArray(receiver) && Object.prototype.hasOwnProperty.call(receiver, name) ? (receiver as Scope)[name] : undefined;
      if (typeof own === 'function') return (own as (...a: unknown[]) => unknown)(...args);
      if ((typeof receiver === 'string' || typeof receiver === 'number' || Array.isArray(receiver)) && Object.prototype.hasOwnProperty.call(METHODS, name)) return METHODS[name](receiver, args);
      throw new Error(`unsupported method ${name}`);
    }
    const fn = this.eval(node.f, scope);
    if (typeof fn !== 'function') throw new Error('not callable');
    return (fn as (...a: unknown[]) => unknown)(...args);
  }
}

const cache = new Map<string, Node>();

/** Evaluates one expression against `scope`; throws when it is not understood. */
export function evaluate(source: string, scope: Scope): unknown {
  let node = cache.get(source);
  if (!node) {
    node = new Parser(tokenize(source)).parse();
    if (cache.size > 500) cache.clear();
    cache.set(source, node);
  }
  return new Run(GLOBALS).eval(node, scope);
}

/** Whether `source` names any identifier in `names` (outside quoted text). */
export function reads(source: string, names: Iterable<string>): boolean {
  const wanted = new Set(names);
  try { return tokenize(source).some(token => token.t === 'id' && wanted.has(token.v) || token.t === 'tpl' && token.parts!.some((part, index) => index % 2 && reads(part, wanted))); } catch { return false; }
}
