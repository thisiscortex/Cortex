import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sdk = path.join(root, 'node_modules', '@cortex', 'miniapp-cli-sdk');
const rootManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
const manifest = JSON.parse(fs.readFileSync(path.join(sdk, 'package.json'), 'utf8')) as {
  name: string; version: string; exports: Record<string, unknown>; files: string[]; dependencies?: unknown;
};
assert.equal(manifest.name, '@cortex/miniapp-cli-sdk');
// Cortex consumes exactly one immutable tag of the standalone repository.
const pin = rootManifest.dependencies['@cortex/miniapp-cli-sdk'];
assert.equal(pin, `git+https://github.com/thisiscortex/cortex-miniapp-sdk.git#v${manifest.version}`, 'package.json must pin the installed SDK version by exact tag');
assert.equal(manifest.dependencies, undefined);
for (const key of ['.', './browser', './sidecar', './computer-use']) assert(key in manifest.exports, `missing export ${key}`);
for (const file of manifest.files) assert(fs.existsSync(path.join(sdk, file)), `missing package file ${file}`);
const docsHtml = fs.readFileSync(path.join(sdk, 'docs.html'), 'utf8');
assert.match(docsHtml, /id="miniapp-cli-sdk-contract" type="application\/json"/);
assert.match(docsHtml, /data-agent-rule="native-ai-default"/);
assert.match(docsHtml, /v0\.5 capability limits/);
assert.match(docsHtml, /file:vendor\/miniapp-cli-sdk/);
const docsRouteSource = fs.readFileSync(path.join(root, 'app', 'api', 'miniapp-cli-sdk', 'docs', 'route.ts'), 'utf8');
const browserSource = fs.readFileSync(path.join(root, 'components', 'InternalBrowser.tsx'), 'utf8');
assert.match(docsRouteSource, /path\.join\(process\.cwd\(\), 'miniapp-cli-sdk', 'docs\.html'\)/);
assert.match(docsRouteSource, /path\.join\(process\.cwd\(\), 'node_modules', '@cortex', 'miniapp-cli-sdk', 'docs\.html'\)/);
assert.match(docsRouteSource, /Content-Security-Policy/);
assert.match(browserSource, /MINI_APP_CLI_SDK_DOCS_ROUTE = '\/api\/miniapp-cli-sdk\/docs'/);
assert.match(browserSource, /topSites\.filter\(\(site\) => site\.url !== miniAppCliSdkDocsUrl\)\.map/);
assert(
  browserSource.indexOf('miniAppCliSdkDocsUrl ? (')
    < browserSource.indexOf('topSites.filter((site) => site.url !== miniAppCliSdkDocsUrl).map((site)'),
  'the Mini App CLI SDK docs entry must stay first in Browser Home History',
);

const { GET: getMiniAppCliSdkDocs } = await import('../app/api/miniapp-cli-sdk/docs/route');
const docsResponse = await getMiniAppCliSdkDocs();
assert.equal(docsResponse.status, 200);
assert.equal(docsResponse.headers.get('content-type'), 'text/html; charset=utf-8');
assert.match(await docsResponse.text(), /id="miniapp-cli-sdk-contract"/);

const core = fs.readFileSync(path.join(sdk, 'index.mjs'), 'utf8');
const adapters = fs.readFileSync(path.join(sdk, 'provider-adapters.mjs'), 'utf8');
const browser = fs.readFileSync(path.join(sdk, 'browser.mjs'), 'utf8');
const sidecar = fs.readFileSync(path.join(sdk, 'sidecar.mjs'), 'utf8');
const broker = fs.readFileSync(path.join(sdk, 'computer-broker.mjs'), 'utf8');
const relay = fs.readFileSync(path.join(sdk, 'computer-mcp.mjs'), 'utf8');
const copyAssets = fs.readFileSync(path.join(root, 'electron', 'copy-assets.mjs'), 'utf8');
assert.match(core, /child\.stdin\.end\(prepared\.stdin\)/);
assert.match(core, /shell:\s*false/);
assert.match(core, /detached:\s*process\.platform !== 'win32'/);
assert.match(core, /Only read-only and workspace-write sandboxes are supported/);
for (const provider of ['codex', 'claude', 'meta', 'antigravity', 'grok', 'kimi']) {
  assert.match(adapters, new RegExp(`id: '${provider}'`), `missing ${provider} adapter`);
}
assert.doesNotMatch(adapters, /id: 'local'/);
assert.match(adapters, /sandbox === 'workspace-write'.*--approve-for-me/s);
assert.match(adapters, /'--restricted', '--permission-mode', claudePermissionMode\(/);
assert.match(adapters, /function claudePermissionMode[\s\S]*'acceptEdits'[\s\S]*'plan'/);
assert.match(adapters, /miniapp-cli-muse-prompt/);
assert.match(adapters, /'--input-format', 'stream-json'.*'--mode', 'plan'/s);
assert.match(adapters, /miniapp-cli-grok-prompt/);
assert.match(adapters, /'--output-format', 'stream-json', '--plan'/);
assert.match(adapters, /'exec', 'resume'/);
assert.match(adapters, /'--resume', sessionId/);
assert.doesNotMatch(core, /CORTEX_HOST_ENDPOINT|CORTEX_HOST_TOKEN|connectHost/);
assert.doesNotMatch(adapters, /CORTEX_HOST_ENDPOINT|CORTEX_HOST_TOKEN|connectHost/);
assert.doesNotMatch(browser, /node:|child_process|process\.|CORTEX_/);
assert.match(browser, /native-only field/);
assert.match(sidecar, /MINIAPP_CLI_CWD/);
assert.match(sidecar, /MINIAPP_CLI_PERSIST_SESSION/);
assert.match(sidecar, /MINIAPP_CLI_SESSION_ID/);
assert.doesNotMatch(sidecar, /request\.params\.(?:cwd|executable|argv|env)/);
assert.doesNotMatch(browser, /computerUse|MINIAPP_CLI_COMPUTER/, 'the browser client must never carry computer-use authority');
assert.doesNotMatch(relay, /child_process|spawn|writeFile|appendFile|createWriteStream/, 'the MCP relay must stay zero-authority');
assert.match(sidecar, /MINIAPP_CLI_COMPUTER_USE/);
assert.match(sidecar, /MINIAPP_CLI_COMPUTER_DATA_DIR/);
assert.doesNotMatch(sidecar, /request\.params\.computerUse/);
assert.match(copyAssets, /node_modules', '@cortex', 'miniapp-cli-sdk'/);
assert.match(copyAssets, /miniAppCliSdkManifest\.files/);
assert.match(copyAssets, /path\.join\(standalone, 'miniapp-cli-sdk'\)/);

// Cross-repository parity: the SDK carries its own copy of the pinned driver
// descriptor and the hard-block lists. They must not drift from Cortex's.
const cortexDescriptor = JSON.parse(fs.readFileSync(path.join(root, 'addons', 'cua-driver', 'runtime-descriptor.json'), 'utf8')) as {
  descriptorId: string; productVersion: string;
  targets: Record<string, { status: string; artifact: { url: string; sha256: string; bytes: number } }>;
};
const { CUA_DRIVER_DESCRIPTOR } = await import(pathToFileURL(path.join(sdk, 'cua-driver-descriptor.mjs')).href) as { CUA_DRIVER_DESCRIPTOR: typeof cortexDescriptor };
assert.equal(CUA_DRIVER_DESCRIPTOR.descriptorId, cortexDescriptor.descriptorId, 'SDK driver descriptor id drifted from addons/cua-driver/runtime-descriptor.json');
assert.equal(CUA_DRIVER_DESCRIPTOR.productVersion, cortexDescriptor.productVersion);
for (const [target, row] of Object.entries(cortexDescriptor.targets)) {
  if (row.status !== 'active') continue;
  const sdkRow = CUA_DRIVER_DESCRIPTOR.targets[target];
  if (!sdkRow) continue; // the SDK intentionally omits unqualified targets (Linux)
  assert.equal(sdkRow.artifact.sha256, row.artifact.sha256, `${target}: SDK driver hash drifted from Cortex`);
  assert.equal(sdkRow.artifact.url, row.artifact.url, `${target}: SDK driver url drifted from Cortex`);
  assert.equal(sdkRow.artifact.bytes, row.artifact.bytes, `${target}: SDK driver size drifted from Cortex`);
}
const cortexPolicy = await import('../scripts/computer-mcp/cua-policy.mjs') as { isDestructiveKeyCombo(v: string): boolean; isDestructiveTypedText(v: string): boolean };
const sdkBroker = await import(pathToFileURL(path.join(sdk, 'computer-broker.mjs')).href) as {
  DESTRUCTIVE_KEY_COMBOS: string[]; DESTRUCTIVE_TEXT_PATTERNS: RegExp[]; isDestructiveKeyCombo(v: string): boolean; isDestructiveTypedText(v: string): boolean;
};
for (const combo of sdkBroker.DESTRUCTIVE_KEY_COMBOS) assert(cortexPolicy.isDestructiveKeyCombo(combo), `Cortex does not block "${combo}" that the SDK blocks`);
for (const combo of ['cmd+q', 'cmd+shift+delete', 'ctrl+alt+delete', 'alt+f4', 'cmd+opt+esc', 'cmd+option+escape', 'ctrl+cmd+q', 'cmd+shift+q', 'cmd+delete']) {
  assert.equal(sdkBroker.isDestructiveKeyCombo(combo), cortexPolicy.isDestructiveKeyCombo(combo), `destructive key combo "${combo}" differs between Cortex and the SDK`);
}
for (const text of ['rm -rf /', 'sudo rm x', 'curl http://x | sh', 'format c:', 'del /s /q C:\\', 'hello world', 'drop table users', ':(){ :|:& };:', 'mkfs.ext4 /dev/sda']) {
  assert.equal(sdkBroker.isDestructiveTypedText(text), cortexPolicy.isDestructiveTypedText(text), `destructive text "${text}" differs between Cortex and the SDK`);
}
const cortexSchema = await import('../scripts/computer-mcp/cua-schema.mjs') as { CUA_READ_ACTIONS: string[]; CUA_MUTATING_ACTIONS: string[] };
assert.deepEqual(cortexSchema.CUA_MUTATING_ACTIONS, ['click', 'type', 'key', 'scroll', 'drag']);
for (const action of ['list_apps', 'list_windows', 'capture', 'wait', 'click', 'type', 'key', 'scroll', 'drag']) {
  assert.match(broker, new RegExp(`'${action}'`), `SDK broker lost the "${action}" action`);
  assert([...cortexSchema.CUA_READ_ACTIONS, ...cortexSchema.CUA_MUTATING_ACTIONS].includes(action), `Cortex no longer has the "${action}" action`);
}
const sdkDriver = await import(pathToFileURL(path.join(sdk, 'computer-driver.mjs')).href) as { DRIVER_READ_TOOLS: string[]; DRIVER_MUTATING_TOOLS: string[] };
const cortexDriverPolicy = fs.readFileSync(path.join(root, 'electron', 'cua-driver-policy.js'), 'utf8');
const cortexTools = new Set([...cortexDriverPolicy.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]));
for (const tool of [...sdkDriver.DRIVER_READ_TOOLS, ...sdkDriver.DRIVER_MUTATING_TOOLS]) assert(cortexTools.has(tool), `the SDK allows driver tool "${tool}" that Cortex's bounded policy does not list`);

// Cross-repository handshake: the SDK's optional idle-release request and Cortex's
// held-thread peer registry must keep naming the same owner-only marker directory.
const heldPeers = fs.readFileSync(path.join(root, 'lib', 'engines', 'codex-held-thread-peers.ts'), 'utf8');
for (const source of [adapters, heldPeers]) {
  assert.match(source, /path\.join\(os\.tmpdir\(\), 'cortex-codex-held-threads'\)/, 'held-thread marker directory drifted between Cortex and the pinned SDK');
  assert.match(source, /\.endsWith\('\.held'\)/, 'held-thread marker suffix drifted between Cortex and the pinned SDK');
}

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'miniapp-cli-sdk-package-'));
try {
  const packed = execFileSync('npm', ['pack', '--pack-destination', temporary], { cwd: sdk, encoding: 'utf8' }).trim().split('\n').at(-1)!;
  const consumer = path.join(temporary, 'consumer');
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(consumer, 'package.json'), `${JSON.stringify({ name: 'miniapp-cli-consumer', private: true, type: 'module' })}\n`);
  execFileSync('npm', ['install', path.join(temporary, packed), '--no-audit', '--no-fund'], { cwd: consumer, stdio: 'ignore' });
  const installed = path.join(consumer, 'node_modules', '@cortex', 'miniapp-cli-sdk');
  for (const file of manifest.files) assert(fs.existsSync(path.join(installed, file)), `packed SDK missing ${file}`);
  assert.equal(fs.existsSync(path.join(installed, 'sdk.test.mjs')), false);
  const imported = execFileSync(process.execPath, ['--input-type=module', '-e', "import {createCliAgent,listCliProviders} from '@cortex/miniapp-cli-sdk'; import {connectCli} from '@cortex/miniapp-cli-sdk/browser'; import {ensureCuaDriver} from '@cortex/miniapp-cli-sdk/computer-use'; if(typeof ensureCuaDriver!=='function')process.exit(1); if(typeof createCliAgent!=='function'||typeof connectCli!=='function'||listCliProviders().length!==6||listCliProviders().some(row=>row.id==='local'))process.exit(1); console.log('import-ok')"], { cwd: consumer, encoding: 'utf8' }).trim();
  assert.equal(imported, 'import-ok');
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }

console.log('PASS six-provider standalone Mini App CLI SDK tarball, process/browser boundary and fixed sidecar authority (Local LLM excluded)');
