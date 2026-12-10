import fs from 'fs';
import os from 'os';
import path from 'path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dopamine-verify-'));
process.env.CORTEX_DOPAMINE_ADDON_ROOT = root;
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DOWNLOADS_DIR = path.join(root, 'Downloads');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

try {
  const bundledSource = path.join(process.cwd(), 'addons', 'dopamine-trading');
  const sessionsApp = fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8');
  const installerSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'dopamine-installer.ts'), 'utf8');
  assert(!installerSource.includes("['mcp', 'remove', 'tradingview']"), 'Dopamine uninstall must preserve an independent TradingView registration.');
  for (const relative of [
    'package.json',
    'scripts/doctor.js',
    'scripts/monitor.js',
    'scripts/service.js',
    'scripts/service-manager.js',
    'scripts/service-supervisor.js',
    'scripts/backtest.js',
    'scripts/patch-tradingview-mcp.js',
    'lib/hl-core/executor.js',
    'monitor/server.py',
    'strategies/hl_bot/STRATEGY.md',
    'strategies/tradingview/pine/ATF_Signals_Cleaned.pine',
    '.agents/plugins/marketplace.json',
    '.claude-plugin/marketplace.json',
    'plugins/dopamine-hyperliquid/.codex-plugin/plugin.json',
    'plugins-claude/dopamine-hyperliquid/.claude-plugin/plugin.json',
  ]) {
    assert(fs.existsSync(path.join(bundledSource, relative)), `bundled add-on missing ${relative}`);
  }
  const tradingViewPatch = fs.readFileSync(path.join(bundledSource, 'scripts', 'patch-tradingview-mcp.js'), 'utf8');
  assert(tradingViewPatch.includes('CORTEX_PATCH_USABLE_CHART_TARGET'), 'TradingView MCP usable-target patch marker is missing.');
  assert(tradingViewPatch.includes('bytes.readUInt32BE(20) >= 180'), 'TradingView MCP patch does not reject collapsed chart surfaces.');
  assert(tradingViewPatch.includes('CORTEX_PATCH_CAPTURE_INDICATOR_LABELS'), 'TradingView MCP indicator-label patch marker is missing.');
  assert(tradingViewPatch.includes('preserve_indicator_labels') && tradingViewPatch.includes('showStudyTitles'), 'TradingView MCP patch does not preserve indicator labels before screenshots.');

  const current = path.join(root, 'current');
  fs.mkdirSync(path.join(current, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(current, 'strategies', 'hl_bot'), { recursive: true });
  fs.mkdirSync(path.join(current, 'tradingview-mcp', 'src', 'cli'), { recursive: true });
  fs.mkdirSync(path.join(current, 'tradingview-mcp', 'node_modules', '@modelcontextprotocol', 'sdk'), { recursive: true });
  fs.mkdirSync(path.join(current, 'config'), { recursive: true });
  fs.writeFileSync(path.join(current, 'package.json'), JSON.stringify({ version: '0.1.0' }));
  fs.writeFileSync(path.join(current, 'scripts', 'service.js'), '');
  fs.copyFileSync(path.join(bundledSource, 'scripts', 'service-manager.js'), path.join(current, 'scripts', 'service-manager.js'));
  fs.copyFileSync(path.join(bundledSource, 'scripts', 'service-supervisor.js'), path.join(current, 'scripts', 'service-supervisor.js'));
  fs.writeFileSync(path.join(current, 'strategies', 'hl_bot', 'STRATEGY.md'), '# Strategy');
  fs.writeFileSync(path.join(current, 'tradingview-mcp', 'src', 'server.js'), '');
  fs.writeFileSync(path.join(current, 'tradingview-mcp', 'src', 'cli', 'index.js'), '');
  fs.writeFileSync(path.join(current, 'tradingview-mcp', 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json'), '{}');
  fs.writeFileSync(path.join(current, 'config', 'service.json'), JSON.stringify({
    dryRun: true,
    execution: { allowLive: false },
  }));
  fs.writeFileSync(path.join(current, 'config', 'rules.json'), JSON.stringify({ rules: [] }));
  fs.writeFileSync(path.join(current, 'scripts', 'monitor.js'), [
    "const value = { monitor: false, tunnel: false, address: '', host: '127.0.0.1', port: 8787, localUrl: 'http://127.0.0.1:8787/m/' + 'a'.repeat(64) };",
    "if (process.argv.includes('--json')) console.log(JSON.stringify(value));",
  ].join('\n'));

  const configModule = await import('../lib/dopamine-config');
  let invalidRejected = false;
  try { configModule.saveDopamineConfig({ publicAddress: 'not-an-address' }); } catch { invalidRejected = true; }
  assert(invalidRejected, 'invalid public address was accepted');

  const publicAddress = `0x${'1'.repeat(40)}`;
  const apiWalletPrivateKey = `0x${'2'.repeat(64)}`;
  let invalidKeyRejected = false;
  try {
    configModule.saveDopamineConfig({ publicAddress, apiWalletPrivateKey: '0x1234' });
  } catch {
    invalidKeyRejected = true;
  }
  assert(invalidKeyRejected, 'invalid API wallet private key was accepted');

  const saved = configModule.saveDopamineConfig({ publicAddress, apiWalletPrivateKey });
  assert(saved.publicAddress === publicAddress, 'public address did not round-trip');
  assert(saved.apiWalletPrivateKey.configured, 'API wallet private key was not marked configured');
  assert(!JSON.stringify(saved).includes(apiWalletPrivateKey), 'configuration response leaked API wallet private key');
  const executionEnv = path.join(root, 'data', 'execution.env');
  assert(fs.readFileSync(executionEnv, 'utf8').includes(apiWalletPrivateKey), 'execution environment did not persist API wallet key');
  if (process.platform !== 'win32') {
    assert((fs.statSync(path.join(root, 'data')).mode & 0o777) === 0o700, 'Dopamine data directory is not owner-only');
    assert((fs.statSync(executionEnv).mode & 0o777) === 0o600, 'Dopamine execution environment is not owner-only');
  }
  const retained = configModule.saveDopamineConfig({ publicAddress });
  assert(retained.apiWalletPrivateKey.configured, 'ordinary address save removed API wallet key');
  assert(configModule.dopamineRuntimeInstalled(), 'managed runtime was not detected');
  const monitor = configModule.getDopamineMonitorStatus();
  assert(monitor.readOnly === true && !('localUrl' in monitor), 'monitor status leaked its authenticated URL');
  const readiness = configModule.getDopamineReadiness();
  assert(!JSON.stringify(readiness).includes(apiWalletPrivateKey), 'readiness leaked API wallet private key');
  assert(readiness.items.some((item) => item.id === 'safe-defaults' && item.state === 'ok'), 'safe defaults were not detected');
  assert(readiness.items.some((item) => item.id === 'tradingview-mcp' && item.state === 'ok'), 'TradingView MCP was not detected');
  assert(readiness.items.some((item) => item.id === 'api-wallet-key' && item.state === 'ok'), 'API wallet readiness was not detected');
  assert(readiness.items.some((item) => item.id === 'service' && item.state === 'unknown'), 'stopped service readiness was not detected');
  assert(readiness.service.running === false && readiness.service.desired === 'stopped', 'service defaulted to running');
  const tradingViewDesktop = readiness.items.find((item) => item.id === 'tradingview-desktop');
  if (tradingViewDesktop?.state !== 'ok' && (process.platform === 'darwin' || process.platform === 'win32')) {
    assert(
      tradingViewDesktop?.action?.kind === 'internal-browser'
        && tradingViewDesktop.action.download === 'tradingview-desktop',
      'TradingView Desktop readiness does not start the fixed command-line download',
    );
  }

  const cleared = configModule.saveDopamineConfig({ publicAddress, clearApiWalletPrivateKey: true });
  assert(!cleared.apiWalletPrivateKey.configured, 'API wallet private key was not removed');
  assert(!fs.readFileSync(executionEnv, 'utf8').includes('HYPERLIQUID_PRIVATE_KEY='), 'removed API wallet key remained on disk');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ listings: [] }), { status: 200 })) as typeof fetch;
  const appstore = await import('../lib/appstore');
  const products = await appstore.fetchAppStoreCatalog();
  assert(products.some((product) => product.id === appstore.DOPAMINE_HYPERLIQUID_PRODUCT_ID), 'curated App Store listing missing');
  globalThis.fetch = (async () => new Response(JSON.stringify({ listings: [{
    id: appstore.DOPAMINE_HYPERLIQUID_PRODUCT_ID,
    name: 'Remote Dopamine',
    kind: 'app',
    status: 'coming_soon',
    tagline: 'remote copy',
    description: 'remote description',
  }] }), { status: 200 })) as typeof fetch;
  const remoteProducts = await appstore.fetchAppStoreCatalog();
  const dopamine = remoteProducts.find((product) => product.id === appstore.DOPAMINE_HYPERLIQUID_PRODUCT_ID);
  assert(
    dopamine?.name === 'Dopamine Trading'
      && dopamine.kind === 'addon'
      && dopamine.status === 'available'
      && dopamine.installer === 'script',
    'remote listing bypassed the curated Dopamine product contract',
  );
  globalThis.fetch = originalFetch;

  console.log('dopamine App Store verifier ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
