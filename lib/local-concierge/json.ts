/**
 * Small JSON parser for externally supplied concierge MCP envelopes.
 *
 * JSON.parse silently accepts duplicate object keys (last one wins), which is
 * unsafe when the first and final values have different authorization meaning.
 * This scanner keeps the normal JSON parser for values but rejects duplicate
 * keys at every object depth before the value is used.
 */
export class LocalConciergeJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalConciergeJsonError';
  }
}

const MAX_NESTING = 32;

export function parseLocalConciergeJson(text: string, maximumBytes: number): unknown {
  if (Buffer.byteLength(text, 'utf8') > maximumBytes) {
    throw new LocalConciergeJsonError('The concierge request is too large.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LocalConciergeJsonError('The concierge request body is invalid JSON.');
  }
  try {
    const scanner = new DuplicateKeyScanner(text);
    scanner.parseDocument();
  } catch (error) {
    if (error instanceof LocalConciergeJsonError) throw error;
    throw new LocalConciergeJsonError('The concierge request body is invalid JSON.');
  }
  return parsed;
}

class DuplicateKeyScanner {
  private index = 0;

  constructor(private readonly source: string) {}

  parseDocument(): void {
    this.skipWhitespace();
    this.parseValue(0);
    this.skipWhitespace();
    if (this.index !== this.source.length) this.invalid();
  }

  private parseValue(depth: number): void {
    if (depth > MAX_NESTING) throw new LocalConciergeJsonError('The concierge JSON nesting is too deep.');
    const char = this.source[this.index];
    if (char === '{') return this.parseObject(depth + 1);
    if (char === '[') return this.parseArray(depth + 1);
    if (char === '"') return void this.parseString();
    if (char === 't') return this.literal('true');
    if (char === 'f') return this.literal('false');
    if (char === 'n') return this.literal('null');
    if (char === '-' || (char >= '0' && char <= '9')) return this.parseNumber();
    this.invalid();
  }

  private parseObject(depth: number): void {
    this.expect('{');
    this.skipWhitespace();
    const keys = new Set<string>();
    if (this.source[this.index] === '}') {
      this.index += 1;
      return;
    }
    while (true) {
      this.skipWhitespace();
      if (this.source[this.index] !== '"') this.invalid();
      const key = this.parseString();
      if (keys.has(key)) throw new LocalConciergeJsonError('The concierge JSON contains a duplicate object key.');
      keys.add(key);
      this.skipWhitespace();
      this.expect(':');
      this.skipWhitespace();
      this.parseValue(depth);
      this.skipWhitespace();
      const delimiter = this.source[this.index];
      if (delimiter === '}') {
        this.index += 1;
        return;
      }
      if (delimiter !== ',') this.invalid();
      this.index += 1;
    }
  }

  private parseArray(depth: number): void {
    this.expect('[');
    this.skipWhitespace();
    if (this.source[this.index] === ']') {
      this.index += 1;
      return;
    }
    while (true) {
      this.parseValue(depth);
      this.skipWhitespace();
      const delimiter = this.source[this.index];
      if (delimiter === ']') {
        this.index += 1;
        return;
      }
      if (delimiter !== ',') this.invalid();
      this.index += 1;
      this.skipWhitespace();
    }
  }

  private parseString(): string {
    const start = this.index;
    this.expect('"');
    while (this.index < this.source.length) {
      const char = this.source[this.index++];
      if (char === '"') {
        try {
          return JSON.parse(this.source.slice(start, this.index)) as string;
        } catch {
          this.invalid();
        }
      }
      if (char === '\\') {
        const escape = this.source[this.index++];
        if (escape === 'u') {
          const digits = this.source.slice(this.index, this.index + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(digits)) this.invalid();
          this.index += 4;
        } else if (!'"\\/bfnrt'.includes(escape || '')) {
          this.invalid();
        }
      } else if (char < ' ') {
        this.invalid();
      }
    }
    this.invalid();
  }

  private parseNumber(): void {
    const rest = this.source.slice(this.index);
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
    if (!match) this.invalid();
    this.index += match![0].length;
  }

  private literal(value: string): void {
    if (this.source.slice(this.index, this.index + value.length) !== value) this.invalid();
    this.index += value.length;
  }

  private expect(value: string): void {
    if (this.source[this.index] !== value) this.invalid();
    this.index += 1;
  }

  private skipWhitespace(): void {
    while (/\s/.test(this.source[this.index] || '')) this.index += 1;
  }

  private invalid(): never {
    throw new LocalConciergeJsonError('The concierge request body is invalid JSON.');
  }
}
