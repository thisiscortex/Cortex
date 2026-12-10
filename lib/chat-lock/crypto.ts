import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAGIC = Buffer.from('CLCV0001');
const CHUNK_BYTES = 1024 * 1024;
const TAG_BYTES = 16;

function nonce(prefix: Buffer, index: number): Buffer {
  const value = Buffer.alloc(12);
  prefix.copy(value, 0);
  value.writeUInt32BE(index, 8);
  return value;
}

function writeAll(fd: number, value: Buffer): void {
  let offset = 0;
  while (offset < value.length) offset += fs.writeSync(fd, value, offset, value.length - offset);
}

function readExact(fd: number, length: number, position: number): Buffer {
  const value = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const read = fs.readSync(fd, value, offset, length - offset, position + offset);
    if (!read) throw new Error('Encrypted chat artifact is truncated.');
    offset += read;
  }
  return value;
}

export function randomDataKey(): Buffer {
  return crypto.randomBytes(32);
}

export function wrapDataKey(publicKeyPem: string, key: Buffer): string {
  return crypto.publicEncrypt({ key: publicKeyPem, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, key).toString('base64');
}

export function encryptChatLockFile(source: string, destination: string, key: Buffer, aad: string): void {
  const sourceFd = fs.openSync(source, 'r');
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const destinationFd = fs.openSync(destination, 'wx', 0o600);
  const prefix = crypto.randomBytes(8);
  const stat = fs.fstatSync(sourceFd);
  const header = Buffer.from(JSON.stringify({ aad, size: stat.size, chunkBytes: CHUNK_BYTES, noncePrefix: prefix.toString('base64') }), 'utf8');
  try {
    writeAll(destinationFd, MAGIC);
    const headerLength = Buffer.alloc(4); headerLength.writeUInt32BE(header.length);
    writeAll(destinationFd, headerLength); writeAll(destinationFd, header);
    let position = 0; let index = 0;
    const buffer = Buffer.alloc(CHUNK_BYTES);
    while (position < stat.size) {
      const count = fs.readSync(sourceFd, buffer, 0, Math.min(buffer.length, stat.size - position), position);
      if (!count) throw new Error('Chat transcript changed while it was being encrypted.');
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce(prefix, index));
      cipher.setAAD(Buffer.from(`${aad}:${index}`, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(buffer.subarray(0, count)), cipher.final()]);
      const recordLength = Buffer.alloc(4); recordLength.writeUInt32BE(count);
      writeAll(destinationFd, recordLength); writeAll(destinationFd, ciphertext); writeAll(destinationFd, cipher.getAuthTag());
      position += count; index += 1;
    }
    fs.fsyncSync(destinationFd);
  } finally {
    fs.closeSync(sourceFd); fs.closeSync(destinationFd);
  }
}

export function decryptChatLockFile(source: string, destination: string, key: Buffer, expectedAad: string): void {
  const sourceFd = fs.openSync(source, 'r');
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  const destinationFd = fs.openSync(destination, 'wx', 0o600);
  try {
    let position = 0;
    if (!readExact(sourceFd, MAGIC.length, position).equals(MAGIC)) throw new Error('Unsupported encrypted chat artifact.');
    position += MAGIC.length;
    const headerLength = readExact(sourceFd, 4, position).readUInt32BE(); position += 4;
    if (headerLength < 2 || headerLength > 64 * 1024) throw new Error('Encrypted chat artifact header is invalid.');
    const header = JSON.parse(readExact(sourceFd, headerLength, position).toString('utf8')) as { aad?: string; size?: number; noncePrefix?: string };
    position += headerLength;
    if (header.aad !== expectedAad || !Number.isSafeInteger(header.size) || header.size! < 0) throw new Error('Encrypted chat artifact identity is invalid.');
    const prefix = Buffer.from(String(header.noncePrefix || ''), 'base64');
    if (prefix.length !== 8) throw new Error('Encrypted chat artifact nonce is invalid.');
    let written = 0; let index = 0;
    while (written < header.size!) {
      const count = readExact(sourceFd, 4, position).readUInt32BE(); position += 4;
      if (count < 1 || count > CHUNK_BYTES || written + count > header.size!) throw new Error('Encrypted chat artifact chunk is invalid.');
      const ciphertext = readExact(sourceFd, count, position); position += count;
      const tag = readExact(sourceFd, TAG_BYTES, position); position += TAG_BYTES;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce(prefix, index));
      decipher.setAAD(Buffer.from(`${expectedAad}:${index}`, 'utf8')); decipher.setAuthTag(tag);
      writeAll(destinationFd, Buffer.concat([decipher.update(ciphertext), decipher.final()]));
      written += count; index += 1;
    }
    if (position !== fs.fstatSync(sourceFd).size) throw new Error('Encrypted chat artifact has trailing data.');
    fs.fsyncSync(destinationFd);
  } catch (error) {
    try { fs.closeSync(destinationFd); } catch {}
    try { fs.rmSync(destination, { force: true }); } catch {}
    throw error;
  } finally {
    try { fs.closeSync(sourceFd); } catch {}
    try { fs.closeSync(destinationFd); } catch {}
  }
}

export function encryptChatLockJson(value: unknown, destination: string, key: Buffer, aad: string): void {
  const temp = `${destination}.${crypto.randomUUID()}.plain`;
  fs.mkdirSync(path.dirname(temp), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: 'wx' });
    encryptChatLockFile(temp, destination, key, aad);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export function decryptChatLockJson<T>(source: string, key: Buffer, aad: string): T {
  const temp = path.join(path.dirname(source), `.${path.basename(source)}.${crypto.randomUUID()}.plain`);
  try {
    decryptChatLockFile(source, temp, key, aad);
    return JSON.parse(fs.readFileSync(temp, 'utf8')) as T;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
