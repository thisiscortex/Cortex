'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');

const {
  SignalValidationError,
  normalizeCoinPair,
  normalizeResolution,
  normalizeSignalPayload,
} = require('../lib/tradingview/signal-adapter');
const { createTradingViewWebhookServer, listenTradingViewWebhook } = require('../lib/tradingview/webhook-server');
const { createOperationQueue } = require('../lib/state-operation-queue');

const SECRET = '0123456789abcdef0123456789abcdef';

function request(port, { path: requestPath = '/webhook', body = '', secret = '' } = {}) {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: requestPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...(secret ? { 'X-Webhook-Secret': secret } : {}),
      },
    }, (response) => {
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { responseBody += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(responseBody) }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

test('normalizes TradingView symbols and numeric resolutions', () => {
  assert.equal(normalizeCoinPair('BINANCE:BTCUSDT.P'), 'BTCUSDT');
  assert.equal(normalizeCoinPair('eth-usd-perp'), 'ETHUSD');
  assert.equal(normalizeResolution('15'), '15m');
  assert.equal(normalizeResolution('60'), '1h');
  assert.equal(normalizeResolution('1440'), '1d');
  assert.equal(normalizeResolution('4H'), '4h');
});

test('normalizes ATF alerts without granting a filter bypass', () => {
  const signal = normalizeSignalPayload({
    id: 'atf-BTCUSDT-15-1234',
    coinPair: 'BTCUSDT',
    signalType: 'greendot',
    resolution: '15',
    indicatorType: 'atf_channel',
    extra: { price: 123.45, trigger: 'supertrend_flip', token: 'must-not-copy' },
  });
  assert.equal(signal.coinPair, 'BTCUSDT');
  assert.equal(signal.signalType, 'greendot');
  assert.equal(signal.resolution, '15m');
  assert.equal(signal.source, 'tradingview_webhook');
  assert.equal(signal.extra.source, 'tradingview_webhook');
  assert.equal(signal.extra.trigger, 'supertrend_flip');
  assert.equal(signal.extra.token, undefined);
});

test('maps Fib action alerts into the existing canonical contract', () => {
  const payload = {
    action: 'FIB_88_2_SHORT',
    symbol: 'BINANCE:ETHUSDT.P',
    close: 3450.25,
    sl: 3525.5,
    tp: 3299.75,
    tf: '60',
    time: '2026-07-17T03:00:00Z',
  };
  const first = normalizeSignalPayload(payload);
  const second = normalizeSignalPayload(payload);
  assert.equal(first.signalType, 'reddot');
  assert.equal(first.indicatorType, 'fib_sniper');
  assert.equal(first.resolution, '1h');
  assert.equal(first.extra.suggestedSl, 3525.5);
  assert.equal(first.extra.suggestedTp, 3299.75);
  assert.equal(first.id, second.id);
});

test('rejects unsupported and malformed signals', () => {
  assert.throws(
    () => normalizeSignalPayload({ coinPair: 'BTCUSDT', signalType: 'close_everything', resolution: '15' }),
    SignalValidationError,
  );
  assert.throws(
    () => normalizeSignalPayload({ coinPair: 'BTC;DROP', signalType: 'buy', resolution: '15' }),
    /symbol must end in USD or USDT/,
  );
});

test('webhook requires a long secret and loopback binding', () => {
  assert.throws(() => createTradingViewWebhookServer({ secret: 'short', onSignal() {} }), /at least 24 bytes/);
  assert.throws(
    () => createTradingViewWebhookServer({ host: '0.0.0.0', secret: SECRET, onSignal() {} }),
    /must bind to loopback/,
  );
});

test('webhook authenticates, validates, and dispatches canonical signals', async (t) => {
  const accepted = [];
  const instance = await listenTradingViewWebhook({
    host: '127.0.0.1',
    port: 0,
    secret: SECRET,
    onSignal(signal) { accepted.push(signal); },
  });
  t.after(() => new Promise((resolve) => instance.server.close(resolve)));

  const payload = { coinPair: 'SOLUSDT', signalType: 'buy', resolution: '5' };
  assert.equal((await request(instance.port, { body: payload })).status, 401);
  assert.equal((await request(instance.port, { body: '{', secret: SECRET })).status, 400);
  const response = await request(instance.port, { body: payload, secret: SECRET });
  assert.equal(response.status, 202);
  assert.equal(response.body.accepted, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].resolution, '5m');

  const queryResponse = await request(instance.port, {
    path: `/webhook?secret=${SECRET}`,
    body: { coinPair: 'BTCUSDT', signalType: 'sell', resolution: '15' },
  });
  assert.equal(queryResponse.status, 202);
});

test('webhook rejects oversized payloads before dispatch', async (t) => {
  const accepted = [];
  const instance = await listenTradingViewWebhook({
    host: '127.0.0.1', port: 0, secret: SECRET, maxBodyBytes: 128,
    onSignal(signal) { accepted.push(signal); },
  });
  t.after(() => new Promise((resolve) => instance.server.close(resolve)));
  const response = await request(instance.port, {
    secret: SECRET,
    body: JSON.stringify({ coinPair: 'BTCUSDT', signalType: 'buy', resolution: '5', padding: 'x'.repeat(256) }),
  });
  assert.equal(response.status, 413);
  assert.equal(accepted.length, 0);
});

test('bundled Pine files are present and ATF dynamic alerts use valid JSON separators', () => {
  const root = path.resolve(__dirname, '..');
  const pineRoot = path.join(root, 'strategies', 'tradingview', 'pine');
  const atf = fs.readFileSync(path.join(pineRoot, 'ATF_Signals_Cleaned.pine'), 'utf8');
  assert.equal(fs.existsSync(path.join(pineRoot, 'fib_882_941.pine')), true);
  assert.equal(fs.existsSync(path.join(pineRoot, 'liquidation_heatmap.pine')), true);
  assert.doesNotMatch(atf, /\+ '\,"coinPair/);
  assert.match(atf, /\+ '\"\,"coinPair/);
});

test('TradingView ingress modules do not read Hyperliquid private-key variables', () => {
  const root = path.resolve(__dirname, '..');
  const source = [
    fs.readFileSync(path.join(root, 'lib', 'tradingview', 'signal-adapter.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'lib', 'tradingview', 'webhook-server.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'scripts', 'tradingview.js'), 'utf8'),
  ].join('\n');
  assert.doesNotMatch(source, /HYPERLIQUID_PRIVATE_KEY|privateKeyEnv/);
});

test('state operation queue prevents signal and monitor writes from overlapping', async () => {
  const enqueue = createOperationQueue();
  const events = [];
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });
  const first = enqueue(async () => {
    events.push('signal:start');
    await gate;
    events.push('signal:end');
  });
  const second = enqueue(async () => {
    events.push('monitor:start');
    events.push('monitor:end');
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['signal:start']);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ['signal:start', 'signal:end', 'monitor:start', 'monitor:end']);
});

test('state operation queue continues after a failed operation', async () => {
  const enqueue = createOperationQueue();
  await assert.rejects(enqueue(async () => { throw new Error('expected'); }), /expected/);
  assert.equal(await enqueue(async () => 'continued'), 'continued');
});
