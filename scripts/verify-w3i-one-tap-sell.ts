import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const checkout = process.env.CORTEX_APP_SOURCE_W3I_ONE_TAP_SELL
  ?? path.resolve(repoRoot, '..', 'w3i-one-tap-sell');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-one-tap-sell-package-'));
process.env.CORTEX_APPS_ROOT = path.join(temporary, 'apps');
process.env.CORTEX_APPSTORE_ENGINE = '1';
process.env.CORTEX_APP_SOURCE_W3I_ONE_TAP_SELL = checkout;

const read = (root: string, relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

try {
  assert(fs.existsSync(path.join(checkout, 'cortex-app.json')), `No W3I One Tap Sell checkout at ${checkout}.`);
  assert(!fs.existsSync(path.join(repoRoot, 'addons', 'w3i-one-tap-sell')), 'W3I One Tap Sell must remain an independent product repository.');
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { resolveAppPackage } = await import('../lib/appstore/package-source');
  const engine = await import('../lib/appstore/engine');
  const appstore = await import('../lib/appstore');
  const manifest = readCortexAppManifest(path.join(checkout, 'cortex-app.json'));
  assert(manifest?.id === 'w3i-one-tap-sell');
  assert.equal(manifest.cortexApiRange, '>=1.4 <2');
  assert.equal(manifest.install.strategy, 'bundled');
  assert.deepEqual(manifest.permissions, []);
  assert.deepEqual(manifest.surfaces.mcp, [
    { name: 'w3i-one-tap-sell', transport: 'stdio', cmd: 'node', args: ['mcp/server.mjs'] },
  ]);
  assert(manifest.surfaces.window && 'openPath' in manifest.surfaces.window);
  for (const relative of manifest.install.bundled?.expectedInstalledPaths ?? []) {
    assert(fs.existsSync(path.join(checkout, relative)), `W3I One Tap Sell package path is missing: ${relative}`);
  }

  const provenance = JSON.parse(read(checkout, 'provenance.json'));
  assert.equal(provenance.upstream.repository, 'https://github.com/dopamineapp/onetapsellnext');
  assert.equal(provenance.upstream.commit, '72ddd8bbec350c8e3fbd2cfab70bc10671fc0362');
  assert.deepEqual(provenance.runtime.supportedWalletTypes, ['EVM', 'SOL', 'SUI', 'BTC']);
  assert.deepEqual(provenance.runtime.walletProviders, {
    EVM: 'MetaMask',
    SOL: 'Phantom',
    SUI: 'Slush',
    BTC: 'UniSat',
  });
  assert.deepEqual(provenance.runtime.reviewConfirmationWords, ['SELL', 'BUYBACK']);
  assert.equal(provenance.runtime.failStopExecution, true);
  assert.match(provenance.runtime.mcpAuthority, /no executable transaction payload/i);
  assert.equal(provenance.runtime.privateKeyCustody, false);
  assert.equal(provenance.runtime.automaticApproval, false);

  const example = read(checkout, '.env.example');
  assert.doesNotMatch(example, /ALCHEMY_DATA_API_KEY=\S+/);
  assert.doesNotMatch(example, /RELAY_API_KEY=\S+/);
  const hook = read(checkout, 'src/features/sell-all/hooks/useSellAllWorkbench.ts');
  const wallet = read(checkout, 'src/features/sell-all/hooks/useEvmWallet.ts');
  const solanaWallet = read(checkout, 'src/features/sell-all/hooks/useSolanaWallet.ts');
  const suiWallet = read(checkout, 'src/features/sell-all/hooks/useSuiWallet.ts');
  const btcWallet = read(checkout, 'src/features/sell-all/hooks/useBtcWallet.ts');
  const review = read(checkout, 'src/features/sell-all/review.ts');
  const buybackReview = read(checkout, 'src/features/sell-all/buyback-review.ts');
  assert(hook.includes('onPrepareSellAllReview'));
  assert(hook.includes('assertSellAllReviewReady'));
  assert(hook.includes('if (result.status === "failed") break'));
  assert(wallet.includes('name !== "MetaMask"'));
  assert(wallet.includes('ensureW3iWallet("evm")'));
  assert(solanaWallet.includes('ensureW3iWallet("sol")'));
  assert(suiWallet.includes('ensureW3iWallet("sui")'));
  assert(btcWallet.includes('ensureW3iWallet("btc")'));
  assert(solanaWallet.includes('isPhantom'));
  assert(suiWallet.includes('walletScore(wallet) >= 3'));
  assert(btcWallet.includes('window.unisat'));
  assert(review.includes('crypto.subtle.digest("SHA-256"'));
  assert(buybackReview.includes('assertBuybackReviewReady'));
  assert(!/privateKey|mnemonic|seedPhrase/i.test(`${hook}\n${wallet}\n${solanaWallet}\n${suiWallet}\n${btcWallet}\n${review}\n${buybackReview}`));

  assert.equal(appstore.W3I_ONE_TAP_SELL_PRODUCT_ID, 'w3i-one-tap-sell');
  assert(appstore.KNOWN_PRODUCT_IDS.has(appstore.W3I_ONE_TAP_SELL_PRODUCT_ID));
  const panel = read(repoRoot, 'components/appstore/AppStorePanel.tsx');
  assert(/WEB3_APP_STORE_PRODUCT_IDS[\s\S]*W3I_ONE_TAP_SELL_PRODUCT_ID/.test(panel));
  assert(panel.includes("[W3I_ONE_TAP_SELL_PRODUCT_ID]: '/web3-app-icons/one-tap-sell.png'"));
  assert(fs.statSync(path.join(repoRoot, 'public', 'web3-app-icons', 'one-tap-sell.png')).size > 100_000);
  const electronExtensions = read(repoRoot, 'products/w3i/electron-extensions.js');
  assert(electronExtensions.includes("'w3i-one-tap-sell': (input) => oneTapSell.openSurface(input)"));
  const controller = read(repoRoot, 'electron/w3i-one-tap-sell-main.js');
  for (const [provider, extensionId] of [
    ['evm', 'nkbihfbeogaeaoehlefnkodbefgpgknn'],
    ['sol', 'bfnaelmomeimhlpmgjnjophhpkkoljpa'],
    ['sui', 'opcgpfmipidbgpenhmajoajpbobppdil'],
    ['btc', 'ppbibelpcjmhbdihakflkdcoccbgbkpo'],
  ]) {
    assert(controller.includes(`${provider}: Object.freeze({`));
    assert(controller.includes(`extensionId: '${extensionId}'`));
  }
  assert(controller.includes('partition: primaryConnection.partition()'));
  assert(controller.includes("ipcMain.handle('w3i-one-tap-sell-ensure-wallet'"));
  assert(controller.includes("ipcMain.handle('w3i-one-tap-sell-open-wallet'"));
  assert(controller.includes("sandbox: true"));
  assert(controller.includes("devTools: false"));
  const internalBrowser = read(repoRoot, 'electron/internal-browser-main.js');
  assert(internalBrowser.includes("openExtensionPopup(popupUrl, null, parentWindow, { title: wallet.name })"));
  assert(internalBrowser.includes("title: popupMode === 'full-page' || parentWindow ? popupTitle : undefined"));

  const packageVerification = spawnSync('node', ['scripts/verify-package.mjs'], { cwd: checkout, encoding: 'utf8' });
  assert.equal(packageVerification.status, 0, packageVerification.stderr || packageVerification.stdout);
  const mcpVerification = spawnSync('node', ['mcp/server.mjs', '--self-test'], { cwd: checkout, encoding: 'utf8' });
  assert.equal(mcpVerification.status, 0, mcpVerification.stderr || mcpVerification.stdout);

  const resolved = resolveAppPackage('w3i-one-tap-sell');
  assert.equal(resolved.trust, 'local-checkout');
  const installManifest = { ...manifest, run: { standalone: null, managed: null } };
  const bindings = {
    run: async () => ({ code: 0, stdout: 'node v22.0.0', stderr: '' }),
    fetchSource: async () => { throw new Error('bundled package must not fetch source'); },
    isPortFree: async () => true,
    httpProbe: async () => 200,
  };
  const installed = await engine.installApp({ manifest: installManifest, packageDir: checkout, bindings });
  assert.equal(installed.status, 'installed');
  assert.equal(installed.strategy, 'bundled');
  await engine.uninstallApp(installManifest, bindings);
  console.log('verify:w3i-one-tap-sell OK');
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
