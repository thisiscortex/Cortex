// Minimal SSE frame parser. Node has no EventSource, and the one behaviour that
// actually matters here — a frame split across chunk boundaries — is exactly what
// a naive `chunk.split('\n\n')` gets wrong.
//
// Kept separate from lib/crucix-bridge.ts so it can be tested by feeding bytes
// without a socket.

export interface SseFrame {
  event: string | null;
  data: string;
}

export class SseParser {
  private buffer = '';

  /**
   * Feed a chunk, get back whatever complete frames it completed. A trailing
   * partial frame stays buffered until the rest arrives.
   */
  push(chunk: string): SseFrame[] {
    // Normalize line endings first so a CRLF stream frames identically.
    this.buffer += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const frames: SseFrame[] = [];

    let boundary = this.buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const block = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 2);
      const frame = parseBlock(block);
      if (frame) frames.push(frame);
      boundary = this.buffer.indexOf('\n\n');
    }
    return frames;
  }

  reset(): void {
    this.buffer = '';
  }
}

function parseBlock(block: string): SseFrame | null {
  let event: string | null = null;
  const data: string[] = [];

  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    // Per the SSE spec a single leading space after the colon is stripped.
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    // id / retry are ignored: Crucix sets neither.
  }

  if (data.length === 0) return null;
  return { event, data: data.join('\n') };
}

/** Parse a frame's data as JSON, or null when it is not valid JSON. */
export function frameJson(frame: SseFrame): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(frame.data);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}
