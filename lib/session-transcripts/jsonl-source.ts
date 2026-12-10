import fs from 'node:fs';

/** Re-iterable snapshot reader; retains one record instead of the whole file. */
export function* iterateJsonlSnapshot(fd: number, size: number): Generator<string> {
  const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, Math.max(1, size)));
  let offset = 0;
  let parts: Buffer[] = [];
  let pendingBytes = 0;
  while (offset < size) {
    const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset);
    if (!read) throw new Error('Transcript changed during read');
    const chunk = buffer.subarray(0, read);
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      if (end < 0) break;
      const head = chunk.subarray(start, end);
      if (pendingBytes) {
        parts.push(head);
        yield Buffer.concat(parts, pendingBytes + head.length).toString('utf8');
        parts = [];
        pendingBytes = 0;
      } else {
        yield head.toString('utf8');
      }
      start = end + 1;
    }
    if (start < read) {
      const tail = Buffer.from(chunk.subarray(start));
      parts.push(tail);
      pendingBytes += tail.length;
    }
    offset += read;
  }
  // Legacy full reads accept a valid final JSON record without a trailing LF.
  yield pendingBytes ? Buffer.concat(parts, pendingBytes).toString('utf8') : '';
}
