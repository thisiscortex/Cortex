import crypto from 'node:crypto';
import fs from 'node:fs';

/** Stream `url` to `destination`, refusing anything over `maxBytes` or not matching `expectedSha256`. */
export async function downloadVerified(options: {
  url: string;
  destination: string;
  expectedSha256: string;
  maxBytes: number;
  fetchImpl?: typeof fetch;
  userAgent: string;
  fail: (message: string) => Error;
}): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(options.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(15 * 60_000),
    headers: { 'User-Agent': options.userAgent, 'Accept-Encoding': 'identity' },
  });
  if (!response.ok || !response.body) {
    throw options.fail(`The download failed (HTTP ${response.status}). Check your internet connection and try again.`);
  }
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(options.destination, 'wx', 0o600);
  try {
    const reader = response.body.getReader();
    let bytes = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = Buffer.from(part.value);
      bytes += chunk.length;
      if (bytes > options.maxBytes) throw options.fail('The download was larger than expected, so Cortex stopped it.');
      fs.writeSync(fd, chunk);
      hash.update(chunk);
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (hash.digest('hex') !== options.expectedSha256) {
    throw options.fail('The download did not match its expected checksum, so Cortex discarded it. Try again.');
  }
}
