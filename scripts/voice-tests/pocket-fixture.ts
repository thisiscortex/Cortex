import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as tar from 'tar';
import { POCKET_RELEASE_URL } from '../../lib/voice/pocket/manifest';

/**
 * A tiny stand-in for the Pocket release asset: a real .tar.gz holding
 * `model.safetensors` and `tokenizer.model` with deterministic pseudo-random
 * bytes, plus an in-memory "GitHub" that serves it with HEAD/GET/Range and an
 * append-only transfer log so a verifier can count real transfers.
 */

export interface PocketFixture {
  archivePath: string;
  release: { url: string; bytes: number; sha256: string };
  modelFiles: Record<string, { bytes: number; sha256: string }>;
}

function pseudoRandom(label: string, bytes: number): Buffer {
  const out = Buffer.alloc(bytes);
  let seed = crypto.createHash('sha256').update(label).digest();
  for (let offset = 0; offset < out.length; offset += seed.length) {
    seed.copy(out, offset, 0, Math.min(seed.length, out.length - offset));
    seed = crypto.createHash('sha256').update(seed).digest();
  }
  return out;
}

const sha = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

export async function buildPocketFixture(dir: string, options: { extraEntry?: boolean } = {}): Promise<PocketFixture> {
  const src = path.join(dir, 'fixture-src');
  fs.mkdirSync(src, { recursive: true });
  const files = { 'model.safetensors': pseudoRandom('model', 1_500_000), 'tokenizer.model': pseudoRandom('tokenizer', 20_000) };
  const modelFiles: PocketFixture['modelFiles'] = {};
  for (const [name, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(src, name), data);
    modelFiles[name] = { bytes: data.length, sha256: sha(data) };
  }
  const names = Object.keys(files);
  if (options.extraEntry) { fs.writeFileSync(path.join(src, 'evil.txt'), 'x'); names.push('evil.txt'); }
  const archivePath = path.join(dir, 'Pocket-English-model.tar.gz');
  await tar.c({ file: archivePath, cwd: src, gzip: true, portable: true }, names);
  const archive = fs.readFileSync(archivePath);
  return { archivePath, release: { url: POCKET_RELEASE_URL, bytes: archive.length, sha256: sha(archive) }, modelFiles };
}

export interface MockOptions {
  /** Append "<pid> <rangeStart>" for every body transfer. */
  logFile?: string;
  chunkBytes?: number;
  chunkDelayMs?: number;
  /** Abort the body after this many bytes (simulates a dropped connection). */
  dropAfterBytes?: number;
  /** Ignore Range and answer 200 with the whole body. */
  ignoreRange?: boolean;
}

export function createReleaseMockFetch(fixture: PocketFixture, options: MockOptions = {}): typeof fetch {
  const body = fs.readFileSync(fixture.archivePath);
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.toString() !== fixture.release.url) return new Response('not found', { status: 404 });
    const headers = new Headers({ 'content-length': String(body.length) });
    if ((init?.method ?? 'GET') === 'HEAD') return new Response(null, { status: 200, headers });
    const range = new Headers(init?.headers).get('range');
    const start = !options.ignoreRange && range ? Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0) : 0;
    if (options.logFile) fs.appendFileSync(options.logFile, `${process.pid} ${start}\n`);
    const chunk = options.chunkBytes ?? 32 * 1024;
    const dropAt = options.dropAfterBytes ?? Infinity;
    let sent = start;
    const signal = init?.signal ?? undefined;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (signal?.aborted) { controller.error(new Error('aborted')); return; }
        if (sent >= body.length) { controller.close(); return; }
        if (sent >= dropAt) { controller.error(new Error('connection dropped')); return; }
        if (options.chunkDelayMs) await new Promise((resolve) => setTimeout(resolve, options.chunkDelayMs));
        const end = Math.min(body.length, sent + chunk, dropAt === Infinity ? body.length : Math.max(dropAt, sent + 1));
        controller.enqueue(new Uint8Array(body.subarray(sent, end)));
        sent = end;
      },
    });
    const partial = start > 0 && !options.ignoreRange;
    const outHeaders = new Headers(headers);
    outHeaders.set('content-length', String(body.length - start));
    if (partial) outHeaders.set('content-range', `bytes ${start}-${body.length - 1}/${body.length}`);
    return new Response(stream, { status: partial ? 206 : 200, headers: outHeaders });
  }) as typeof fetch;
}

/** Everything the gate reads from disk to call the voice "ready" (a fake venv + profile; no Python runs). */
export function installFakeRuntime(voiceTtsRoot: string): void {
  const site = process.platform === 'win32'
    ? path.join(voiceTtsRoot, '.venv', 'Lib', 'site-packages', 'pocket_tts-2.1.0.dist-info')
    : path.join(voiceTtsRoot, '.venv', 'lib', 'python3.12', 'site-packages', 'pocket_tts-2.1.0.dist-info');
  fs.mkdirSync(site, { recursive: true });
  const python = process.platform === 'win32'
    ? path.join(voiceTtsRoot, '.venv', 'Scripts', 'python.exe')
    : path.join(voiceTtsRoot, '.venv', 'bin', 'python3');
  fs.mkdirSync(path.dirname(python), { recursive: true });
  fs.writeFileSync(python, '#!/bin/sh\n');
  const profile = path.join(voiceTtsRoot, 'profiles', 'jarvis', 'pocket.safetensors');
  fs.mkdirSync(path.dirname(profile), { recursive: true });
  fs.writeFileSync(profile, 'profile');
}
