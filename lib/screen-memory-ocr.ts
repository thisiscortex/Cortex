import { execFile } from 'node:child_process';

// OCR for screen-memory frames via the system tesseract binary (no new npm
// dependency). Returns '' whenever OCR is unavailable: empty input, missing
// binary, bad exit, or timeout. Only `eng` traineddata ships on this Mac, so
// Vietnamese diacritics come back lossy — still useful for recall search.
export function ocrPng(
  png: Buffer,
  { lang = 'eng', timeoutMs = 20_000 }: { lang?: string; timeoutMs?: number } = {},
): Promise<string> {
  if (!png || png.length === 0) return Promise.resolve('');
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: string) => {
      if (!done) {
        done = true;
        resolve(value);
      }
    };
    let child;
    try {
      child = execFile(
        'tesseract',
        ['stdin', 'stdout', '-l', lang],
        { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => finish(err ? '' : String(stdout ?? '').trim()),
      );
    } catch {
      finish('');
      return;
    }
    child.on('error', () => finish(''));
    try {
      if (child.stdin) {
        child.stdin.on('error', () => {});
        child.stdin.write(png);
        child.stdin.end();
      }
    } catch {
      finish('');
    }
  });
}
