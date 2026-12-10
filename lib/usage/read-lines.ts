import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setImmediate } from 'node:timers/promises';

/** Stream transcripts, including zstd archives, without blocking a request on a whole file. */
export async function* readUsageLines(filePath: string): AsyncGenerator<string> {
  const child = filePath.endsWith('.zst')
    ? spawn('zstd', ['-dc', filePath], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    : null;
  const input = child?.stdout || fs.createReadStream(filePath);
  const finished = child ? new Promise<Error | null>((resolve) => {
    child.once('error', resolve);
    child.once('close', (code) => resolve(code === 0 ? null : new Error(`zstd exited with code ${code}`)));
  }) : null;
  const lines = createInterface({ input, crlfDelay: Infinity });
  // readline does not forward stream errors to its async iterator on every Node version.
  let readError: Error | undefined;
  input.on('error', (error: Error) => { readError = error; lines.close(); });
  child?.once('error', () => lines.close());
  let lastYield = performance.now();
  try {
    for await (const line of lines) {
      yield line;
      if (performance.now() - lastYield > 12) {
        await setImmediate();
        lastYield = performance.now();
      }
    }
    if (readError) throw readError;
    const error = await finished;
    if (error) throw error;
  } finally {
    lines.close();
    input.destroy();
    if (child && child.exitCode == null) child.kill();
  }
}
