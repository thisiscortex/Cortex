const STRING_CHARS = 16 * 1024;
const CHUNK_BYTES = 64 * 1024;

// A conservative upper bound allows ordinary small DTOs to keep the fast native
// serializer. Six bytes per UTF-16 unit covers every JSON escape/UTF-8 encoding.
function fitsNative(value: unknown, remaining: { bytes: number }): boolean {
  const stack: Array<{ iterator: Iterator<unknown>; owner?: object }> = [{ iterator: [value][Symbol.iterator]() }];
  const ancestors = new Set<object>();
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const next = frame.iterator.next();
    if (next.done) { if (frame.owner) ancestors.delete(frame.owner); stack.pop(); continue; }
    const item = next.value;
    if (typeof item === 'string') remaining.bytes -= 2 + 6 * item.length;
    else if (item !== null && typeof item === 'object') {
      if (ancestors.has(item)) return false;
      ancestors.add(item);
      remaining.bytes -= 2;
      if (Array.isArray(item)) {
        remaining.bytes -= item.length;
        stack.push({ iterator: item[Symbol.iterator](), owner: item });
      } else {
        stack.push({ owner: item, iterator: (function* () {
          for (const key of Object.keys(item)) {
            const child = (item as Record<string, unknown>)[key];
            if (child === undefined) continue;
            remaining.bytes -= 4 + 6 * key.length;
            yield child;
          }
        })() });
      }
    } else remaining.bytes -= JSON.stringify(item)?.length ?? 4;
    if (remaining.bytes < 0) return false;
  }
  return true;
}

function* quoted(value: string): Generator<string> {
    yield '"';
    for (let start = 0; start < value.length;) {
      let end = Math.min(value.length, start + STRING_CHARS);
      // A surrogate pair must be escaped together, including at chunk seams.
      if (end < value.length && value.charCodeAt(end - 1) >= 0xd800
        && value.charCodeAt(end - 1) <= 0xdbff) end--;
      yield JSON.stringify(value.slice(start, end)).slice(1, -1);
      start = end;
    }
    yield '"';
}

function* entries(value: object): Generator<[string, unknown]> {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) yield [String(i), value[i] === undefined ? null : value[i]];
  } else {
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) yield [key, item];
    }
  }
}

/** Plain JSON DTOs, including deep tool inputs, without recursive call stacks. */
function* tokens(value: unknown): Generator<string> {
  type Frame = { type: 'value'; value: unknown } | {
    type: 'container'; value: object; iterator: Iterator<[string, unknown]>; first: boolean; array: boolean;
  };
  const stack: Frame[] = [{ type: 'value', value }];
  const ancestors = new Set<object>();
  while (stack.length) {
    const frame = stack.pop()!;
    if (frame.type === 'container') {
      const next = frame.iterator.next();
      if (next.done) { ancestors.delete(frame.value); yield frame.array ? ']' : '}'; continue; }
      if (!frame.first) yield ',';
      frame.first = false;
      stack.push(frame);
      if (!frame.array) { yield* quoted(next.value[0]); yield ':'; }
      stack.push({ type: 'value', value: next.value[1] });
    } else {
      const item = frame.value;
      if (typeof item === 'string') yield* quoted(item);
      else if (item !== null && typeof item === 'object') {
        if (ancestors.has(item)) throw new TypeError('Circular session response');
        ancestors.add(item);
        const array = Array.isArray(item);
        yield array ? '[' : '{';
        stack.push({ type: 'container', value: item, iterator: entries(item), first: true, array });
      } else {
        const json = JSON.stringify(item);
        if (json === undefined) throw new TypeError('Session response contains a non-JSON value');
        yield json;
      }
    }
  }
}

function* chunks(value: unknown): Generator<Buffer<ArrayBuffer>> {
  let pending: string[] = [];
  let bytes = 0;
  for (const token of tokens(value)) {
    pending.push(token);
    bytes += Buffer.byteLength(token);
    if (bytes >= CHUNK_BYTES) {
      yield Buffer.from(pending.join(''));
      pending = [];
      bytes = 0;
    }
  }
  if (pending.length) yield Buffer.from(pending.join(''));
}

/** Buffer cacheable responses; stream larger ones with network backpressure. */
export function sessionJsonBody(value: unknown, maxBufferedBytes: number): {
  body: Buffer<ArrayBuffer> | ReadableStream<Uint8Array>;
  buffer: Buffer<ArrayBuffer> | null;
} {
  if (fitsNative(value, { bytes: maxBufferedBytes })) {
    const buffer = Buffer.from(JSON.stringify(value));
    return { body: buffer, buffer };
  }
  const iterator = chunks(value);
  const prefix: Buffer<ArrayBuffer>[] = [];
  let bytes = 0;
  for (;;) {
    const next = iterator.next();
    if (next.done) {
      const buffer = Buffer.concat(prefix, bytes);
      return { body: buffer, buffer };
    }
    prefix.push(next.value);
    bytes += next.value.length;
    if (bytes > maxBufferedBytes) break;
  }
  let index = 0;
  return {
    buffer: null,
    body: new ReadableStream<Uint8Array>({
      pull(controller) {
        try {
          if (index < prefix.length) {
            const chunk = prefix[index];
            prefix[index++] = null!;
            controller.enqueue(chunk);
          } else {
            const next = iterator.next();
            if (next.done) controller.close();
            else controller.enqueue(next.value);
          }
        } catch (error) { iterator.return(undefined); controller.error(error); }
      },
      cancel() { prefix.length = 0; iterator.return(undefined); },
    }),
  };
}
