import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const checkout = process.env.CORTEX_APP_SOURCE_W3I_AUCTION
  ?? path.resolve(repoRoot, '..', 'w3i-auction');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-auction-package-'));
process.env.CORTEX_APPS_ROOT = path.join(temporary, 'apps');
process.env.CORTEX_APPSTORE_ENGINE = '1';
process.env.CORTEX_APP_SOURCE_W3I_AUCTION = checkout;

const read = (root: string, relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

try {
  assert(fs.existsSync(path.join(checkout, 'cortex-app.json')), `No W3I Auction checkout at ${checkout}.`);
  assert(!fs.existsSync(path.join(repoRoot, 'addons', 'w3i-auction')), 'W3I Auction must remain an independent product repository.');
  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const { resolveAppPackage } = await import('../lib/appstore/package-source');
  const engine = await import('../lib/appstore/engine');
  const manifest = readCortexAppManifest(path.join(checkout, 'cortex-app.json'));
  assert(manifest?.id === 'w3i-auction');
  const packageJson = JSON.parse(read(checkout, 'package.json')) as { version?: string };
  assert.equal(packageJson.version, manifest.version, 'W3I Auction package and manifest versions must match.');
  const versionParts = manifest.version.split('.').map(Number);
  assert(
    versionParts.length === 3
      && versionParts.every((part) => Number.isSafeInteger(part) && part >= 0)
      && (versionParts[0]! > 0 || versionParts[1]! >= 3),
    `W3I Auction must be version 0.3.0 or newer, got ${manifest.version}.`,
  );
  assert.equal(manifest.cortexApiRange, '>=1.4 <2');
  assert.equal(manifest.install.strategy, 'bundled');
  assert.deepEqual(manifest.permissions, []);
  assert.deepEqual(manifest.surfaces.mcp, [
    { name: 'w3i-auction', transport: 'stdio', cmd: 'node', args: ['mcp/server.mjs'] },
  ]);
  assert(manifest.surfaces.window && 'openPath' in manifest.surfaces.window);
  // The MCP can build calldata now, so the guide that governs how it is approved
  // is part of the package, not documentation. Tools without their workflow is
  // the shape this product must never ship.
  assert.deepEqual(manifest.surfaces.skills, ['skills/auction-metamask/SKILL.md']);
  for (const relative of manifest.install.bundled?.expectedInstalledPaths ?? []) {
    assert(fs.existsSync(path.join(checkout, relative)), `W3I Auction package path is missing: ${relative}`);
  }

  const provenance = JSON.parse(read(checkout, 'provenance.json')) as {
    network?: { name?: string; chainId?: number; rpcUrl?: string; explorerUrl?: string };
    factory?: { address?: string; runtimeCodeKeccak256?: string; sourceVerified?: boolean };
    schemaVersion?: number;
    defaultNetwork?: string;
    deployments?: Record<string, {
      network?: { name?: string; chainId?: number; rpcUrl?: string; explorerUrl?: string };
      factory?: { address?: string; runtimeCodeKeccak256?: string; sourceVerified?: boolean };
    }>;
  };
  const testnet = provenance.deployments?.testnet ?? { network: provenance.network, factory: provenance.factory };
  if (provenance.schemaVersion === 2) assert.equal(provenance.defaultNetwork, 'testnet');
  assert.equal(testnet.network?.name, 'Robinhood Testnet');
  assert.equal(testnet.network?.chainId, 46_630);
  assert.equal(testnet.network?.rpcUrl, 'https://rpc.testnet.chain.robinhood.com');
  assert.equal(testnet.network?.explorerUrl, 'https://explorer.testnet.chain.robinhood.com');
  assert.equal(testnet.factory?.address, '0xFdBB39f8D4EEf8c83973a136822e8569239c8291');
  assert.match(String(testnet.factory?.runtimeCodeKeccak256 || ''), /^0x[a-f0-9]{64}$/);
  assert.equal(testnet.factory?.sourceVerified, false);

  // Mainnet rides in the same package on the same factory address. Leaving it
  // unpinned here would let a real-money deployment change without this
  // verifier noticing, which is the one thing the testnet pin exists to prevent.
  if (provenance.schemaVersion === 2) {
    const mainnet = provenance.deployments?.mainnet;
    assert(mainnet, 'W3I Auction v0.4+ must declare its mainnet deployment.');
    assert.equal(mainnet.network?.name, 'Robinhood Mainnet');
    assert.equal(mainnet.network?.chainId, 4_663);
    assert.equal(mainnet.network?.rpcUrl, 'https://rpc.mainnet.chain.robinhood.com');
    assert.equal(mainnet.factory?.address, testnet.factory?.address);
    assert.equal(mainnet.factory?.runtimeCodeKeccak256, testnet.factory?.runtimeCodeKeccak256);
    assert.notEqual(mainnet.network?.chainId, testnet.network?.chainId);
  }

  const config = read(checkout, 'src/config/contracts.ts');
  for (const needle of [
    'REQUIRED_CHAIN_ID = deployment.network.chainId',
    'REQUIRED_CHAIN_HEX = `0x${REQUIRED_CHAIN_ID.toString(16)}`',
    'RPC_URL = deployment.network.rpcUrl',
    'FACTORY_ADDRESS = deployment.factory.address',
    'FACTORY_RUNTIME_CODE_HASH = deployment.factory.runtimeCodeKeccak256',
  ]) assert(config.includes(needle), `W3I Auction lost testnet boundary: ${needle}`);
  // The write half of the MCP prepares bytes and stops. A signing, approval or
  // submission path reaching the product's own service is the boundary failure
  // that would turn an agent's plan into chain state without the user.
  const mcpDomain = read(checkout, 'control/mcp-domain.mjs');
  assert(mcpDomain.includes('prepare_auction_action'), 'W3I Auction must expose its prepared-write tool.');
  assert(
    !/eth_sendTransaction|eth_sign|signTransaction|privateKey|mnemonic|seedPhrase/.test(mcpDomain),
    'W3I Auction MCP must not gain a signing or submission path.',
  );
  // The app guide owns what is specific to auctions and defers the shared wallet
  // workflow to the bundled `wallet-backed-apps` guide, so that a second
  // wallet-backed product does not have to restate it — or restate it differently.
  const skill = read(checkout, manifest.surfaces.skills[0]!);
  for (const needle of ['prepare_auction_action', 'assess_auction_action', 'wallet-backed-apps']) {
    assert(skill.includes(needle), `W3I Auction skill lost its approval workflow: ${needle}`);
  }
  assert(
    fs.existsSync(path.join(repoRoot, 'cortex-skills', 'wallet-backed-apps', 'SKILL.md')),
    'The app guide defers to a bundled wallet workflow that is not present.',
  );

  const contracts = read(checkout, 'src/services/contractService.ts');
  assert(contracts.includes('assertFactoryIntegrity'));
  assert(contracts.includes('assertFactoryAuction'));
  const wallet = read(checkout, 'src/utils/ethers.ts');
  assert(wallet.includes('withMetaMaskApproval'));
  assert(
    wallet.includes('confirmTestnetAction') || wallet.includes('confirmNetworkAction'),
    'Auction writes must retain an explicit network-aware review before MetaMask approval',
  );
  assert(!/privateKey|mnemonic|seedPhrase/i.test(`${contracts}\n${wallet}`));

  const appstore = read(repoRoot, 'components/appstore/AppStorePanel.tsx');
  assert(/WEB3_APP_STORE_PRODUCT_IDS[\s\S]*W3I_AUCTION_PRODUCT_ID/.test(appstore));
  assert(appstore.includes("[W3I_AUCTION_PRODUCT_ID]: '/web3-app-icons/auction.jpeg'"));
  const icon = path.join(repoRoot, 'public', 'web3-app-icons', 'auction.jpeg');
  assert(fs.statSync(icon).size > 100_000, 'W3I Auction must ship its reviewed product artwork.');
  const electronExtensions = read(repoRoot, 'products/w3i/electron-extensions.js');
  assert(electronExtensions.includes("'w3i-auction': (input) => auction.openSurface(input)"));
  const packageVerification = spawnSync('node', ['scripts/verify-package.mjs'], { cwd: checkout, encoding: 'utf8' });
  assert.equal(packageVerification.status, 0, packageVerification.stderr || packageVerification.stdout);
  const mcpVerification = spawnSync('node', ['mcp/server.mjs', '--self-test'], { cwd: checkout, encoding: 'utf8' });
  assert.equal(mcpVerification.status, 0, mcpVerification.stderr || mcpVerification.stdout);

  const resolved = resolveAppPackage('w3i-auction');
  assert.equal(resolved.trust, 'local-checkout');
  const installManifest = {
    ...manifest,
    run: { standalone: null, managed: null },
  };
  const bindings = {
    run: async () => ({ code: 0, stdout: 'node v22.0.0', stderr: '' }),
    fetchSource: async () => { throw new Error('bundled package must not fetch source'); },
    isPortFree: async () => true,
    httpProbe: async () => 200,
  };
  const installed = await engine.installApp({ manifest: installManifest, packageDir: checkout, bindings });
  assert.equal(installed.status, 'installed');
  assert.equal(installed.strategy, 'bundled');

  // Both surfaces are discovered from the installed manifest rather than from a
  // list in core, so the only proof they reach a session is to ask for them.
  const { installedAppMcpSpecs } = await import('../lib/appstore/engine/mcp');
  const spec = installedAppMcpSpecs().find((entry) => entry.name === 'w3i-auction');
  assert(spec, 'installedAppMcpSpecs() does not offer the w3i-auction server.');
  assert(fs.existsSync(spec.serverPath), `W3I Auction MCP entry point is missing at ${spec.serverPath}.`);
  assert.equal(spec.env.CORTEX_APP_ID, 'w3i-auction');

  const { listCortexSkills } = await import('../lib/cortex-skills/registry');
  const skills = listCortexSkills();
  for (const relative of manifest.surfaces.skills) {
    const expected = path.basename(path.dirname(relative));
    const contributed = skills.find((entry) => entry.name === expected);
    assert(contributed, `The skill "${expected}" is not contributed to a session.`);
    assert.equal(contributed.app, 'w3i-auction', `"${expected}" is contributed by "${contributed.app}".`);
  }

  await engine.uninstallApp(installManifest, bindings);
  console.log('verify:w3i-auction OK');
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
