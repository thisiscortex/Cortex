// @ts-expect-error Bun provides this module in the test runner.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ocrPng } from './screen-memory-ocr';

let savedPath = '';
let fakeBin = '';

function writeFakeTesseract(name: string, body: string): void {
  const file = path.join(fakeBin, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

beforeEach(() => {
  savedPath = process.env.PATH ?? '';
  fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-fake-'));
});

afterEach(() => {
  process.env.PATH = savedPath;
  fs.rmSync(fakeBin, { recursive: true, force: true });
});

describe('screen-memory OCR wrapper', () => {
  test('returns trimmed text from the tesseract binary', async () => {
    writeFakeTesseract('tesseract', 'cat >/dev/null; printf "  hello world\\n"');
    process.env.PATH = `${fakeBin}${path.delimiter}${savedPath}`;
    expect(await ocrPng(Buffer.from('fakepng'))).toBe('hello world');
  });

  test('empty input never spawns anything', async () => {
    process.env.PATH = '';
    expect(await ocrPng(Buffer.alloc(0))).toBe('');
  });

  test('missing binary resolves to empty string', async () => {
    process.env.PATH = fakeBin; // no tesseract inside
    expect(await ocrPng(Buffer.from('fakepng'))).toBe('');
  });

  test('bad exit resolves to empty string', async () => {
    writeFakeTesseract('tesseract', 'cat >/dev/null; exit 1');
    process.env.PATH = `${fakeBin}${path.delimiter}${savedPath}`;
    expect(await ocrPng(Buffer.from('fakepng'))).toBe('');
  });
});
