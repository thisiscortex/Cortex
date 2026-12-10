import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DOPAMINE_DEFAULT_WEBHOOK_URL,
  encryptPairingPayload,
  parsePairingUri,
  PairingError,
} from '../lib/dopamine-mobile-link/pairing-payload';
import { createDopamineMobileLink, LinkError } from '../lib/dopamine-mobile-link';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const NOW = Date.parse('2026-10-07T09:00:00.000Z');
const API_KEY = 'test-api-key-123456';
const NONCE = '00112233445566778899aabbccddeeff';

// Produced by the Dopamine mobile app (buildPairingUri in wallet-app, branch feat/dopamine/w3i-connect).
// If this stops parsing, the shared QR contract (secret, key derivation, layout) has diverged.
const MOBILE_VECTOR = 'w3i-dopamine://pair?v=2&d=nacSVDrKkyxn5sb4TTJAG3pscRHeMGW5g9czX_B6F4lIKmfmfgtHDVjwl2oZ785Ufv-tzmb_DveSlHuFLHDIofoOQ4Oiil6k7zXF6OsbhyBeQe9ZTpA3SgSRmpxNekiQsgug5_hIhJq-B-z-hlFraFfBIzMa-Owf4Hf2bl80aNwwTr9hXEVjvtsEFdte5vw2';

const uriFor = (body: Record<string, unknown>) => `w3i-dopamine://pair?v=2&d=${encryptPairingPayload(JSON.stringify(body))}`;
const validBody = (overrides: Record<string, unknown> = {}) => ({
  k: API_KEY,
  n: NONCE,
  e: NOW + 5 * 60 * 1000,
  w: DOPAMINE_DEFAULT_WEBHOOK_URL,
  a: 'tr***@gmail.com',
  ...overrides,
});

function expectPairingError(run: () => unknown, code: string, label: string) {
  try {
    run();
  } catch (error) {
    assert(error instanceof PairingError && error.code === code, `${label}: expected ${code}, got ${String(error)}`);
    return;
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`);
}

async function expectLinkError(run: () => Promise<unknown>, code: string, label: string) {
  try {
    await run();
  } catch (error) {
    assert(error instanceof LinkError && error.code === code, `${label}: expected ${code}, got ${String(error)}`);
    return;
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`);
}

interface Call { url: string; init: RequestInit & { redirect?: string } }
const jsonResponse = (status: number) => new Response(null, { status });

async function main() {
  const logs: string[] = [];
  const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const name of Object.keys(originals) as (keyof typeof originals)[]) {
    console[name] = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-mobile-link-'));
  const filePath = path.join(dir, 'integrations', 'dopamine-mobile', 'pairing.json');
  try {
    // --- QR parsing ---
    const mobile = parsePairingUri(MOBILE_VECTOR, NOW);
    assert(mobile.apiKey === 'vector-key-12345' && mobile.nonce === NONCE, 'mobile-made QR must decode');
    assert(mobile.accountLabel === 've***@example.com', 'mobile QR account label');
    assert(mobile.webhookUrl === DOPAMINE_DEFAULT_WEBHOOK_URL, 'mobile QR webhook');

    const parsed = parsePairingUri(uriFor(validBody()), NOW);
    assert(parsed.apiKey === API_KEY && parsed.webhookUrl === DOPAMINE_DEFAULT_WEBHOOK_URL, 'valid QR parses');
    assert(parsePairingUri(uriFor(validBody({ w: undefined })), NOW).webhookUrl === DOPAMINE_DEFAULT_WEBHOOK_URL, 'missing webhook falls back to default');

    expectPairingError(() => parsePairingUri(uriFor(validBody({ e: NOW - 1 })), NOW), 'EXPIRED', 'expired');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ w: 'https://evil.example/hook' })), NOW), 'UNTRUSTED_WEBHOOK', 'foreign webhook');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ w: 'http://api.dopamineapp.com/x' })), NOW), 'UNTRUSTED_WEBHOOK', 'http webhook');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ w: 'https://api.dopamineapp.com.evil.io/x' })), NOW), 'UNTRUSTED_WEBHOOK', 'suffix trick');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ w: 'https://user:pw@api.dopamineapp.com/x' })), NOW), 'UNTRUSTED_WEBHOOK', 'webhook credentials');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ k: 'short' })), NOW), 'INVALID_KEY', 'short key');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ k: 'has space in key!' })), NOW), 'INVALID_KEY', 'key charset');
    expectPairingError(() => parsePairingUri(uriFor(validBody({ n: 'xyz' })), NOW), 'INVALID_NONCE', 'nonce');
    expectPairingError(() => parsePairingUri('https://example.com', NOW), 'INVALID_FORMAT', 'foreign scheme');
    expectPairingError(() => parsePairingUri('w3i-dopamine://pair?v=1&k=abc', NOW), 'UNSUPPORTED_VERSION', 'old version');
    expectPairingError(() => parsePairingUri('w3i-dopamine://pair?v=2&d=AAAA', NOW), 'TAMPERED', 'garbage payload');
    expectPairingError(() => parsePairingUri(`w3i-dopamine://pair?v=2&d=${'A'.repeat(3000)}`, NOW), 'INVALID_FORMAT', 'oversized');
    const goodUri = uriFor(validBody());
    const flipped = goodUri.slice(0, -10) + (goodUri.at(-10) === 'A' ? 'B' : 'A') + goodUri.slice(-9);
    expectPairingError(() => parsePairingUri(flipped, NOW), 'TAMPERED', 'bit flip fails the MAC');

    // --- pairing, status, send ---
    const calls: Call[] = [];
    let nextStatus = 204;
    let behaviour: 'status' | 'throw' | 'abort' = 'status';
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (behaviour === 'throw') throw new Error('connect ECONNREFUSED');
      if (behaviour === 'abort') {
        return new Promise((_, reject) => init.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        }));
      }
      return jsonResponse(nextStatus);
    }) as unknown as typeof fetch;
    const link = createDopamineMobileLink({ filePath, fetch: fakeFetch, now: () => new Date(NOW), timeoutMs: 50, desktopName: 'Test Mac' });

    assert(link.getLinkStatus().paired === false, 'starts unpaired');
    await expectLinkError(() => link.sendSignal({ coinpair: 'BTCUSD', resolution: '1h', signalType: 'buy', strategyId: 's1' }), 'NOT_PAIRED', 'send before pairing');
    await expectLinkError(() => link.sendTest(), 'NOT_PAIRED', 'test before pairing');

    nextStatus = 401;
    await expectLinkError(() => link.pair(goodUri), 'UNAUTHORIZED', '401 on pair');
    assert(!fs.existsSync(filePath), 'a rejected key must not be stored');

    behaviour = 'throw';
    await expectLinkError(() => link.pair(goodUri), 'NETWORK', 'network failure');
    behaviour = 'abort';
    await expectLinkError(() => link.pair(goodUri), 'TIMEOUT', 'timeout');
    assert(!fs.existsSync(filePath), 'failed pair attempts must not store anything');

    behaviour = 'status';
    nextStatus = 204;
    calls.length = 0;
    const status = await link.pair(goodUri);
    assert(status.paired && status.accountLabel === 'tr***@gmail.com' && status.webhookHost === 'api.dopamineapp.com', 'paired status');
    assert(status.lastTest?.ok === true && status.lastTest.status === '204', 'last test recorded');
    assert(!JSON.stringify(status).includes(API_KEY), 'status must not contain the api key');
    assert(calls.length === 1 && calls[0].url === DOPAMINE_DEFAULT_WEBHOOK_URL, 'test signal goes to the webhook');
    assert(calls[0].init.redirect === 'error', 'redirects must not be followed');
    const testBody = JSON.parse(String(calls[0].init.body));
    assert(testBody.apiKey === API_KEY && testBody.coinpair === 'BTCUSD' && testBody.signalType === 'buy', 'test signal body');
    assert(testBody.raw.w3i.kind === 'test' && testBody.raw.w3i.nonce === NONCE && testBody.raw.w3i.v === 1, 'test signal carries the QR nonce');
    assert(testBody.raw.w3i.desktopName === 'Test Mac' && testBody.raw.w3i.sentAt === new Date(NOW).toISOString(), 'test signal meta');

    assert(fs.existsSync(filePath), 'pairing file stored after a 2xx');
    if (process.platform !== 'win32') {
      assert((fs.statSync(filePath).mode & 0o777) === 0o600, 'pairing file must be 0600');
      assert((fs.statSync(path.dirname(filePath)).mode & 0o777) === 0o700, 'pairing dir must be 0700');
    }
    assert(!JSON.stringify(link.getLinkStatus()).includes(API_KEY), 'GET status must not contain the api key');

    calls.length = 0;
    const live = await link.sendSignal({ coinpair: 'ETHUSDT', resolution: '4h', signalType: 'closeBuy', strategyId: 'mean-rev', strategyName: 'Mean reversion' });
    assert(live.status === 204, 'live signal accepted');
    const liveBody = JSON.parse(String(calls[0].init.body));
    assert(liveBody.raw.w3i.kind === 'live' && liveBody.raw.w3i.strategyId === 'mean-rev' && liveBody.raw.w3i.strategyName === 'Mean reversion', 'live signal meta');

    const bad: Array<Record<string, string>> = [
      { coinpair: 'btcusd', resolution: '1h', signalType: 'buy', strategyId: 's' },
      { coinpair: 'BTCUSD', resolution: '2h', signalType: 'buy', strategyId: 's' },
      { coinpair: 'BTCUSD', resolution: '1h', signalType: 'trend', strategyId: 's' },
      { coinpair: 'BTCUSD', resolution: '1h', signalType: 'buy', strategyId: 'has space' },
    ];
    calls.length = 0;
    for (const input of bad) {
      await expectLinkError(() => link.sendSignal(input as never), 'INVALID_SIGNAL', `invalid ${JSON.stringify(input)}`);
    }
    assert(calls.length === 0, 'invalid signals must never reach the network');

    nextStatus = 500;
    await expectLinkError(() => link.sendTest(), 'HTTP_500', 'server error');
    assert(link.getLinkStatus().lastTest?.ok === false && link.getLinkStatus().lastTest?.status === 'HTTP_500', 'failed test is recorded');

    assert(link.unpair().paired === false && !fs.existsSync(filePath), 'unpair removes the file');

    // --- no secret in logs ---
    for (const line of logs) {
      assert(!line.includes(API_KEY) && !line.includes('vector-key-12345'), 'logs must never contain an api key');
    }
  } finally {
    Object.assign(console, originals);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('verify-dopamine-mobile-link: ok');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
