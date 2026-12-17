import { Buffer } from 'node:buffer';

// Binary frames for local computer-use transport (PLAN.md step 9, opendesk
// protocol shape, MIT). One frame is version + type + JSON metadata plus
// one raw byte payload, length-prefixed so a stream of frames parses
// without ambiguity:
//
//   magic(2) version(1) type(1) metaLen(4 BE) meta(JSON) payloadLen(4 BE) payload(raw)
//
// Screenshots ride as raw PNG bytes, never base64. Decoders keep unknown
// metadata fields untouched so old readers skip what they do not know.

export const FRAME_MAGIC_0 = 0xcf;
export const FRAME_MAGIC_1 = 0x55;
export const FRAME_VERSION = 1;

export const FRAME_HELLO = 0x01;
export const FRAME_SCREENSHOT = 0x02;
export const FRAME_RESULT = 0x03;
export const FRAME_ERROR = 0x04;

const HEADER_BYTES = 2 + 1 + 1 + 4;

function checkMagic(buffer, offset) {
  if (buffer[offset] !== FRAME_MAGIC_0 || buffer[offset + 1] !== FRAME_MAGIC_1) {
    throw new Error('frame: bad magic');
  }
}

export function encodeFrame({ type, fields = {}, payload } = {}) {
  if (!Number.isInteger(type) || type < 0 || type > 255) throw new Error('frame: bad type');
  const meta = Buffer.from(JSON.stringify(fields ?? {}), 'utf8');
  const body = payload ? Buffer.from(payload) : Buffer.alloc(0);
  const out = Buffer.alloc(HEADER_BYTES + meta.length + 4 + body.length);
  out[0] = FRAME_MAGIC_0;
  out[1] = FRAME_MAGIC_1;
  out[2] = FRAME_VERSION;
  out[3] = type;
  out.writeUInt32BE(meta.length, 4);
  meta.copy(out, HEADER_BYTES);
  out.writeUInt32BE(body.length, HEADER_BYTES + meta.length);
  body.copy(out, HEADER_BYTES + meta.length + 4);
  return out;
}

export function decodeFrame(buffer) {
  const bytes = Buffer.from(buffer);
  if (bytes.length < HEADER_BYTES + 4) throw new Error('frame: truncated header');
  checkMagic(bytes, 0);
  const version = bytes[2];
  if (version !== FRAME_VERSION) throw new Error(`frame: unsupported version ${version}`);
  const type = bytes[3];
  const metaLen = bytes.readUInt32BE(4);
  const metaEnd = HEADER_BYTES + metaLen;
  if (bytes.length < metaEnd + 4) throw new Error('frame: truncated metadata');
  let fields = null;
  try {
    fields = JSON.parse(bytes.subarray(HEADER_BYTES, metaEnd).toString('utf8'));
  } catch {
    throw new Error('frame: corrupt metadata');
  }
  const payloadLen = bytes.readUInt32BE(metaEnd);
  const payloadEnd = metaEnd + 4 + payloadLen;
  if (bytes.length < payloadEnd) throw new Error('frame: truncated payload');
  return {
    version,
    type,
    fields: fields && typeof fields === 'object' ? fields : {},
    payload: bytes.subarray(metaEnd + 4, payloadEnd),
    bytesConsumed: payloadEnd,
  };
}

/** Split a byte stream into frames, returning complete frames plus the tail. */
export function splitFrames(buffer) {
  const bytes = Buffer.from(buffer);
  const frames = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (bytes.length - offset < HEADER_BYTES + 4) break;
    try {
      checkMagic(bytes, offset);
    } catch {
      throw new Error(`frame: bad magic at offset ${offset}`);
    }
    const metaLen = bytes.readUInt32BE(offset + 4);
    const metaEnd = offset + HEADER_BYTES + metaLen;
    if (bytes.length < metaEnd + 4) break;
    const payloadLen = bytes.readUInt32BE(metaEnd);
    if (bytes.length < metaEnd + 4 + payloadLen) break;
    const frame = decodeFrame(bytes.subarray(offset, metaEnd + 4 + payloadLen));
    frames.push({ ...frame, offset });
    offset = metaEnd + 4 + payloadLen;
  }
  return { frames, tail: bytes.subarray(offset) };
}

export function helloFrame(capabilities) {
  return encodeFrame({ type: FRAME_HELLO, fields: { capabilities: capabilities ?? {} } });
}
