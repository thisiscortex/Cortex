'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const grpc = require('@grpc/grpc-js');

const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_DISCOVERY_BYTES = 64 * 1024;
const MAX_TEXT_BYTES = 16 * 1024;
const SCREENSHOT_PATH = '/android.emulation.control.EmulatorController/streamScreenshot';
const GET_SCREENSHOT_PATH = '/android.emulation.control.EmulatorController/getScreenshot';
const SET_CLIPBOARD_PATH = '/android.emulation.control.EmulatorController/setClipboard';

function encodeVarint(value) {
  let remaining = BigInt(value);
  if (remaining < 0n) throw new Error('Negative protobuf varint.');
  const bytes = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining) byte |= 0x80;
    bytes.push(byte);
  } while (remaining);
  return Buffer.from(bytes);
}

function fieldVarint(field, value) {
  return Buffer.concat([encodeVarint(field << 3), encodeVarint(value)]);
}

function fieldBytes(field, value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(bytes.length), bytes]);
}

function encodeImageFormat({ format = 0, width = 0, height = 0 } = {}) {
  const parts = [fieldVarint(1, format)];
  if (width) parts.push(fieldVarint(3, width));
  if (height) parts.push(fieldVarint(4, height));
  return Buffer.concat(parts);
}

function encodeClipData({ text } = {}) {
  if (typeof text !== 'string') throw new Error('Invalid emulator clipboard text.');
  const bytes = Buffer.from(text, 'utf8');
  if (!bytes.length || bytes.length > MAX_TEXT_BYTES) throw new Error('Invalid emulator clipboard text.');
  return fieldBytes(1, bytes);
}

function readVarint(buffer, cursor) {
  let value = 0n;
  for (let shift = 0n; shift <= 63n; shift += 7n) {
    if (cursor.offset >= buffer.length) throw new Error('Truncated protobuf varint.');
    const byte = buffer[cursor.offset++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return value;
  }
  throw new Error('Oversized protobuf varint.');
}

function readLengthDelimited(buffer, cursor) {
  const length = Number(readVarint(buffer, cursor));
  if (!Number.isSafeInteger(length) || length < 0 || cursor.offset + length > buffer.length) {
    throw new Error('Invalid protobuf length.');
  }
  const value = buffer.subarray(cursor.offset, cursor.offset + length);
  cursor.offset += length;
  return value;
}

function skipField(buffer, cursor, wire) {
  if (wire === 0) { readVarint(buffer, cursor); return; }
  if (wire === 1) { cursor.offset += 8; }
  else if (wire === 2) { readLengthDelimited(buffer, cursor); return; }
  else if (wire === 5) { cursor.offset += 4; }
  else throw new Error('Unsupported protobuf wire type.');
  if (cursor.offset > buffer.length) throw new Error('Truncated protobuf field.');
}

function decodeImageFormat(buffer) {
  const cursor = { offset: 0 };
  const result = { format: 0, width: 0, height: 0 };
  while (cursor.offset < buffer.length) {
    const tag = Number(readVarint(buffer, cursor));
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 0 && field === 1) result.format = Number(readVarint(buffer, cursor));
    else if (wire === 0 && field === 3) result.width = Number(readVarint(buffer, cursor));
    else if (wire === 0 && field === 4) result.height = Number(readVarint(buffer, cursor));
    else skipField(buffer, cursor, wire);
  }
  return result;
}

function decodePngFrame(input) {
  const buffer = Buffer.from(input);
  if (buffer.length > MAX_FRAME_BYTES + 1024) throw new Error('Android emulator frame is too large.');
  const cursor = { offset: 0 };
  let format = null;
  let image = null;
  let seq = 0;
  let timestampUs = 0n;
  while (cursor.offset < buffer.length) {
    const tag = Number(readVarint(buffer, cursor));
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 2 && field === 1) format = decodeImageFormat(readLengthDelimited(buffer, cursor));
    else if (wire === 2 && field === 4) image = readLengthDelimited(buffer, cursor);
    else if (wire === 0 && field === 5) seq = Number(readVarint(buffer, cursor));
    else if (wire === 0 && field === 6) timestampUs = readVarint(buffer, cursor);
    else skipField(buffer, cursor, wire);
  }
  if (!format || format.format !== 0 || !Number.isInteger(format.width) || !Number.isInteger(format.height)
    || format.width < 1 || format.height < 1 || format.width > 4096 || format.height > 4096
    || !image || image.length < 8 || image.length > MAX_FRAME_BYTES
    || !image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    throw new Error('Android emulator returned an invalid PNG frame.');
  }
  return { bytes: image, width: format.width, height: format.height, seq, timestampUs };
}

function decodePngImage(input) {
  return decodePngFrame(input).bytes;
}

function emptyResponse() { return {}; }
function serializeEmpty() { return Buffer.alloc(0); }

const SERVICE = Object.freeze({
  streamScreenshot: { path: SCREENSHOT_PATH, requestStream: false, responseStream: true, requestSerialize: encodeImageFormat, responseDeserialize: decodePngFrame },
  getScreenshot: { path: GET_SCREENSHOT_PATH, requestStream: false, responseStream: false, requestSerialize: encodeImageFormat, responseDeserialize: decodePngImage },
  setClipboard: { path: SET_CLIPBOARD_PATH, requestStream: false, responseStream: false, requestSerialize: encodeClipData, responseDeserialize: emptyResponse },
});

function discoveryDirectories({ platform, env, home }) {
  const roots = platform === 'darwin'
    ? [path.join(home, 'Library', 'Caches', 'TemporaryItems')]
    : [env.TEMP, env.TMP, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Temp'), path.join(home, 'AppData', 'Local', 'Temp')];
  return [...new Set(roots.filter((value) => typeof value === 'string' && path.isAbsolute(value)))]
    .map((root) => path.join(root, 'avd', 'running'));
}

function readDiscovery({ pid, expectedPort, platform, env, home, fsImpl = fs }) {
  if (!Number.isSafeInteger(pid) || pid < 1 || !Number.isSafeInteger(expectedPort) || expectedPort < 1024 || expectedPort > 65535) return null;
  for (const directory of discoveryDirectories({ platform, env, home })) {
    for (const name of [`pid_${pid}.ini`, `pid_${pid}_info.ini`]) {
      const file = path.join(directory, name);
      try {
        const stat = fsImpl.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > MAX_DISCOVERY_BYTES) continue;
        const values = new Map();
        for (const line of fsImpl.readFileSync(file, 'utf8').split(/\r?\n/)) {
          const separator = line.indexOf('=');
          if (separator > 0) values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
        }
        const port = Number(values.get('grpc.port'));
        const token = values.get('grpc.token');
        if (port !== expectedPort || typeof token !== 'string' || token.length < 16 || token.length > 8192 || /[\u0000-\u001f\u007f]/.test(token)) continue;
        return { port, token };
      } catch { /* Discovery is created asynchronously by the emulator. */ }
    }
  }
  return null;
}

async function waitForDiscovery(options) {
  const pause = options.pause || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = readDiscovery(options);
    if (result) return result;
    await pause(100);
  }
  throw new Error('Android Emulator gRPC authorization did not become available.');
}

function reserveLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function createAndroidEmulatorGrpcTransport({ port, token, grpcImpl = grpc }) {
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535 || typeof token !== 'string') {
    throw new Error('Invalid Android Emulator gRPC endpoint.');
  }
  const Client = grpcImpl.makeGenericClientConstructor(SERVICE, 'EmulatorController');
  const client = new Client(`127.0.0.1:${port}`, grpcImpl.credentials.createInsecure(), {
    'grpc.enable_http_proxy': 0,
    'grpc.max_receive_message_length': MAX_FRAME_BYTES + 1024,
    'grpc.max_send_message_length': MAX_TEXT_BYTES + 1024,
  });
  const metadata = () => {
    const value = new grpcImpl.Metadata();
    value.set('authorization', `Bearer ${token}`);
    return value;
  };
  const unary = (method, request, timeout = 5_000) => new Promise((resolve, reject) => {
    client[method](request, metadata(), { deadline: Date.now() + timeout }, (error, response) => error ? reject(error) : resolve(response));
  });
  return {
    streamScreenshots({ width, height, onFrame, onError }) {
      let stopped = false;
      const call = client.streamScreenshot({ format: 0, width, height }, metadata());
      call.on('data', (frame) => { if (!stopped) onFrame(frame); });
      call.on('error', (error) => {
        if (!stopped && error?.code !== grpcImpl.status.CANCELLED) onError(error);
      });
      return () => { stopped = true; call.cancel(); };
    },
    screenshotPng: ({ width = 0, height = 0 } = {}) => unary('getScreenshot', { format: 0, width, height }, 8_000),
    setClipboard: (text) => unary('setClipboard', { text }),
    close: () => client.close(),
  };
}

module.exports = {
  createAndroidEmulatorGrpcTransport,
  decodePngFrame,
  encodeClipData,
  encodeImageFormat,
  readDiscovery,
  reserveLoopbackPort,
  waitForDiscovery,
};
