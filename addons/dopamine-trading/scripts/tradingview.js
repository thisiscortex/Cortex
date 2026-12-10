#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { normalizeSignalPayload } = require('../lib/tradingview/signal-adapter');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_CONFIG = path.join(ROOT, 'config', 'service.json');
const PINE_FILES = [
  'ATF_Signals_Cleaned.pine',
  'fib_882_941.pine',
  'liquidation_heatmap.pine',
];

function argValue(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return '';
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function readConfig(args) {
  const configured = argValue(args, '--config') || DEFAULT_CONFIG;
  const file = path.resolve(process.cwd(), configured);
  return { file, value: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

function readPayload(args) {
  const file = argValue(args, '--file');
  const inline = argValue(args, '--json');
  if (file && inline) throw new Error('Use only one of --file or --json');
  if (file) return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), file), 'utf8'));
  if (inline) return JSON.parse(inline);
  if (args.includes('--stdin')) return JSON.parse(fs.readFileSync(0, 'utf8'));
  throw new Error('validate requires --file PAYLOAD.json, --json JSON, or --stdin');
}

function probeWebhook(host, port) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const request = http.get({ host, port, path: '/health/tradingview', timeout: 700 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

async function status(args) {
  const { file, value: config } = readConfig(args);
  const webhook = config.signalSource?.tradingViewWebhook || {};
  const host = String(webhook.host || '127.0.0.1');
  const port = Number(webhook.port || 8790);
  const secretEnv = String(webhook.secretEnv || 'TRADINGVIEW_WEBHOOK_SECRET');
  const strategyDir = path.join(ROOT, 'strategies', 'tradingview', 'pine');
  const strategies = PINE_FILES.map((name) => ({
    name,
    installed: fs.existsSync(path.join(strategyDir, name)),
  }));
  const result = {
    config: file,
    signalSource: config.signalSource?.type || 'websocket',
    webhook: {
      enabled: webhook.enabled === true,
      listening: await probeWebhook(host, port),
      host,
      port,
      secretEnv,
      secretConfigured: Boolean(process.env[secretEnv]),
    },
    pineStrategies: strategies,
  };
  console.log(JSON.stringify(result, null, 2));
}

function usage() {
  console.log('Usage: npm run tradingview -- <status|validate|sample> [--config FILE]');
  console.log('       npm run tradingview -- validate --file PAYLOAD.json');
}

async function main(args = process.argv.slice(2)) {
  const command = args[0] || 'status';
  if (command === 'status') return status(args.slice(1));
  if (command === 'validate') {
    console.log(JSON.stringify(normalizeSignalPayload(readPayload(args.slice(1))), null, 2));
    return;
  }
  if (command === 'sample') {
    console.log(JSON.stringify(normalizeSignalPayload({
      id: 'atf-BTCUSDT-15-example',
      coinPair: 'BTCUSDT',
      signalType: 'greendot',
      resolution: '15',
      indicatorType: 'atf_channel',
      extra: { price: 100000, trigger: 'supertrend_flip' },
    }), null, 2));
    return;
  }
  usage();
  throw new Error(`Unknown TradingView command: ${command}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`TradingView command failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main, probeWebhook, readPayload, status };
