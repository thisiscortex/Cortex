/**
 * Strict JSON reading for App Store data files.
 *
 * `JSON.parse` silently keeps the LAST of two duplicate object keys, so a
 * reviewed file can differ from the parsed one. Anything a third party writes
 * and Cortex acts on is scanned first.
 *
 * `lib/appstore/manifest.ts` carries its own copy of this scanner, written
 * before there was a second caller. It is deliberately NOT changed here:
 * manifest parsing is on every install, every MCP spawn and every Store render,
 * and moving it is a refactor that belongs to whoever next has reason to touch
 * that file — not to the change that added a new install strategy. When that
 * happens, this is the home.
 */

export class StrictJsonError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'StrictJsonError';
  }
}

/** Reject duplicate object keys anywhere in the document. */
export function assertNoDuplicateJsonObjectKeys(source: string, label: string): void {
  let offset = 0;
  const fail = (): never => {
    throw new StrictJsonError(`The ${label} is unreadable.`, 'json_unreadable');
  };
  const skipWhitespace = (): void => {
    while (offset < source.length && /\s/.test(source[offset]!)) offset += 1;
  };
  const parseString = (): string => {
    if (source[offset] !== '"') return fail();
    offset += 1;
    let out = '';
    while (offset < source.length) {
      const character = source[offset]!;
      if (character === '\\') {
        out += source.slice(offset, offset + 2);
        offset += 2;
        continue;
      }
      if (character === '"') {
        offset += 1;
        return out;
      }
      out += character;
      offset += 1;
    }
    return fail();
  };
  const parseValue = (): void => {
    skipWhitespace();
    const character = source[offset];
    if (character === '{') {
      offset += 1;
      const keys = new Set<string>();
      skipWhitespace();
      if (source[offset] === '}') { offset += 1; return; }
      for (;;) {
        skipWhitespace();
        const key = parseString();
        if (keys.has(key)) {
          throw new StrictJsonError(`The ${label} declares "${key}" twice.`, 'json_duplicate_key');
        }
        keys.add(key);
        skipWhitespace();
        if (source[offset] !== ':') return fail();
        offset += 1;
        parseValue();
        skipWhitespace();
        if (source[offset] === ',') { offset += 1; continue; }
        if (source[offset] === '}') { offset += 1; return; }
        return fail();
      }
    }
    if (character === '[') {
      offset += 1;
      skipWhitespace();
      if (source[offset] === ']') { offset += 1; return; }
      for (;;) {
        parseValue();
        skipWhitespace();
        if (source[offset] === ',') { offset += 1; continue; }
        if (source[offset] === ']') { offset += 1; return; }
        return fail();
      }
    }
    if (character === '"') { parseString(); return; }
    const literal = source.slice(offset).match(/^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if (!literal) return fail();
    offset += literal[0].length;
  };
  parseValue();
  skipWhitespace();
  if (offset !== source.length) fail();
}

/** Parse bytes as UTF-8 JSON, refusing duplicate keys and non-UTF-8 input. */
export function parseStrictJsonBytes(sourceBytes: Buffer, label: string): unknown {
  const source = sourceBytes.toString('utf8');
  if (!Buffer.from(source, 'utf8').equals(sourceBytes)) {
    throw new StrictJsonError(`The ${label} is not valid UTF-8.`, 'json_unreadable');
  }
  try {
    assertNoDuplicateJsonObjectKeys(source, label);
    return JSON.parse(source);
  } catch (error) {
    if (error instanceof StrictJsonError) throw error;
    throw new StrictJsonError(`The ${label} is unreadable.`, 'json_unreadable');
  }
}
