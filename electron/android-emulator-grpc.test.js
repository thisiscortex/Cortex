'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createAndroidEmulatorGrpcTransport,
  decodePngFrame,
  encodeImageFormat,
  readDiscovery,
  reserveLoopbackPort,
} = require('./android-emulator-grpc');

function varint(value) {
  let remaining = BigInt(value);
  const result = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining) byte |= 0x80;
    result.push(byte);
  } while (remaining);
  return Buffer.from(result);
}

function bytes(field, value) {
  return Buffer.concat([varint((field << 3) | 2), varint(value.length), value]);
}

test('protobuf codec validates bounded PNG frames', () => {
  const format = encodeImageFormat({ format: 0, width: 2, height: 1 });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const encoded = Buffer.concat([bytes(1, format), bytes(4, png), varint(5 << 3), varint(7), varint(6 << 3), varint(1234)]);
  assert.deepEqual(decodePngFrame(encoded), { bytes: png, width: 2, height: 1, seq: 7, timestampUs: 1234n });
  assert.throws(() => decodePngFrame(Buffer.concat([bytes(1, format), bytes(4, Buffer.alloc(5))])), /invalid PNG frame/);
});

test('discovery accepts only the expected port and a regular bounded token file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-grpc-'));
  const directory = path.join(root, 'Library', 'Caches', 'TemporaryItems', 'avd', 'running');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'pid_4242.ini');
  fs.writeFileSync(file, 'grpc.port=8556\ngrpc.token=fixture-token-1234567890\n');
  try {
    assert.deepEqual(readDiscovery({ pid: 4242, expectedPort: 8556, platform: 'darwin', env: {}, home: root }), {
      port: 8556, token: 'fixture-token-1234567890',
    });
    assert.equal(readDiscovery({ pid: 4242, expectedPort: 8557, platform: 'darwin', env: {}, home: root }), null);
    const target = path.join(directory, 'discovery-target.ini');
    fs.renameSync(file, target);
    fs.symlinkSync(target, file);
    assert.equal(readDiscovery({ pid: 4242, expectedPort: 8556, platform: 'darwin', env: {}, home: root }), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('discovery resolves the emulator-owned Windows temp location', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-grpc-win-'));
  const temp = path.join(root, 'Temp');
  const directory = path.join(temp, 'avd', 'running');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'pid_5252_info.ini'), 'grpc.port=8656\ngrpc.token=windows-fixture-token-1234\n');
  try {
    assert.deepEqual(readDiscovery({ pid: 5252, expectedPort: 8656, platform: 'win32', env: { TEMP: temp }, home: root }), {
      port: 8656, token: 'windows-fixture-token-1234',
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('transport authenticates every stream and clipboard call', async () => {
  const calls = [];
  class Metadata {
    constructor() { this.values = new Map(); }
    set(key, value) { this.values.set(key, value); }
  }
  class Client {
    constructor(target, credentials, options) { calls.push({ method: 'construct', target, credentials, options }); }
    streamScreenshot(request, metadata) {
      const stream = new EventEmitter();
      stream.cancel = () => { stream.cancelled = true; };
      calls.push({ method: 'streamScreenshot', request, metadata, stream });
      return stream;
    }
    setClipboard(request, metadata, options, callback) { calls.push({ method: 'setClipboard', request, metadata, options }); callback(null, {}); }
    getScreenshot(request, metadata, options, callback) { calls.push({ method: 'getScreenshot', request, metadata, options }); callback(null, Buffer.from('png')); }
    close() { calls.push({ method: 'close' }); }
  }
  const grpcImpl = {
    Metadata,
    credentials: { createInsecure: () => ({}) },
    makeGenericClientConstructor: () => Client,
    status: { CANCELLED: 1 },
  };
  const transport = createAndroidEmulatorGrpcTransport({ port: 8556, token: 'secret-token', grpcImpl });
  const stop = transport.streamScreenshots({ width: 540, height: 1200, onFrame: () => {}, onError: () => {} });
  await transport.setClipboard('Français');
  assert.equal(calls.filter((entry) => ['streamScreenshot', 'setClipboard'].includes(entry.method))
    .every((entry) => entry.metadata.values.get('authorization') === 'Bearer secret-token'), true);
  assert.equal(calls.find((entry) => entry.method === 'construct').options['grpc.enable_http_proxy'], 0);
  assert.deepEqual(calls.find((entry) => entry.method === 'streamScreenshot').request, { format: 0, width: 540, height: 1200 });
  stop();
  assert.equal(calls.find((entry) => entry.method === 'streamScreenshot').stream.cancelled, true);
  transport.close();
});

test('loopback port reservation returns a bindable user port', async () => {
  const port = await reserveLoopbackPort();
  assert.equal(Number.isInteger(port) && port > 1024 && port <= 65535, true);
});
