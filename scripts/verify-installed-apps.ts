import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
// @ts-expect-error Bun provides this verifier-only mock runtime.
import { mock } from 'bun:test';
import type { Conversation } from '../lib/types';
import { installedAppSourceForSession } from '../components/session-workspace/installedAppSource';
import { metaReadyForDefault, persistDefaultProvider } from '../components/session-workspace/providerPersistence';

const require = createRequire(import.meta.url);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-installed-apps-'));
// Windows TEMP normally lives inside Home. Keep the mocked Home separate from
// the Project/external fixtures so the relocation assertions test both gates.
const home = path.join(root, 'home');
fs.mkdirSync(home);
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.CORTEX_INSTALLED_APPS_DIR = path.join(root, 'state');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'runtime-state');
process.env.ELECTRON_INSTALLED_APPS_TOKEN = 'a'.repeat(64);
const project = path.join(root, 'project');
fs.mkdirSync(project, { recursive: true });
const htmlPath = path.join(project, 'dashboard.html');
const assetPath = path.join(project, 'theme.css');
fs.writeFileSync(assetPath, 'body{color:#fff}');
fs.writeFileSync(htmlPath, '<!doctype html><title>Signal Board</title><link rel="stylesheet" href="theme.css"><script src="https://cdn.example/app.js"></script><h1>Ready</h1>');

assert.deepEqual(
  installedAppSourceForSession('antigravity', 'antigravity', null, { slug: 'agy-project', sessionId: 'agy-session' }),
  { provider: 'antigravity', slug: 'agy-project', sessionId: 'agy-session' },
  'fresh Antigravity drafts use provider-identified ids before sendUrl adoption',
);
assert.deepEqual(
  installedAppSourceForSession('grok', 'grok', null, { slug: 'grok-project', sessionId: 'grok-session' }),
  { provider: 'grok', slug: 'grok-project', sessionId: 'grok-session' },
  'fresh Grok drafts use provider-identified ids before sendUrl adoption',
);
assert.deepEqual(
  installedAppSourceForSession('local', 'codex', { slug: 'active', sessionId: 'active-id' }, { slug: 'draft', sessionId: 'draft-id' }),
  { provider: 'codex', slug: 'active', sessionId: 'active-id' },
  'an adopted canonical session wins over its earlier draft identity',
);
assert.equal(installedAppSourceForSession('grok', 'grok', null, null), null, 'pre-identification drafts expose no install provenance');
assert.equal(installedAppSourceForSession('chatgpt', 'codex', { slug: 'x', sessionId: 'y' }, null), null, 'web conversations expose no install provenance');
assert.equal(installedAppSourceForSession('local', 'codex', { slug: '', sessionId: 'y' }, null), null, 'incomplete ids expose no install provenance');
console.log('PASS installed-app source context uses canonical local session identity, independent of voice');

let persistedProvider = '';
await persistDefaultProvider('meta', async (_input, init) => {
  persistedProvider = JSON.parse(String(init?.body)).defaultProvider;
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
});
assert.equal(persistedProvider, 'meta');
await assert.rejects(
  persistDefaultProvider('meta', async () => new Response(JSON.stringify({ error: 'Meta is not ready.' }), {
    status: 409, headers: { 'content-type': 'application/json' },
  })),
  /Meta is not ready/,
  'a resolved HTTP 409 must never be treated as persisted provider state',
);
assert.equal(metaReadyForDefault({ enabled: true, configured: true, mode: 'subscription', source: 'subscription' }), true);
assert.equal(metaReadyForDefault({ enabled: true, configured: false, mode: 'subscription', source: 'subscription' }), false);
assert.equal(metaReadyForDefault({ enabled: false, configured: false, mode: 'api_key', source: 'none' }), false);
const providerSelectorSource = fs.readFileSync(path.join(process.cwd(), 'components', 'session-workspace', 'ProviderSelector.tsx'), 'utf8');
assert.match(providerSelectorSource, /persistDefaultProvider\(next\)/, 'provider selector must inspect HTTP-level persistence failures');
assert.doesNotMatch(providerSelectorSource, /fetch\(['"]\/api\/settings/, 'provider selector must not bypass checked persistence');
const sessionsAppSource = fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8');
assert.match(sessionsAppSource, /providerRef\.current === 'meta' && metaReadyForDefault\(status\)/, 'Muse refresh must reconcile only the still-selected ready provider');
console.log('PASS default-provider persistence rejects HTTP failures and gates Muse reconciliation on readiness');

let conversation: Conversation = { title: 'fixture', messages: [] };
mock.module('../lib/engines', () => ({
  getEngine: () => ({
    getProjectDirectory: () => project,
    readSession: () => conversation,
  }),
}));

const { INSTALLED_APP_DETECTORS } = await import('../lib/installed-apps/detectors');
const powershellWrite = "$path = Join-Path (Get-Location) 'dashboard.html'\n$html = @'\n<!doctype html><title>Windows QA Counter</title>\n'@\n[IO.File]::WriteAllText($path, $html)";
const fixtures: Array<{ provider: 'claude' | 'codex' | 'meta' | 'antigravity'; tool: { name: string; input: unknown } }> = [
  { provider: 'claude', tool: { name: 'Write', input: { file_path: htmlPath, content: '<html />' } } },
  { provider: 'codex', tool: { name: 'apply_patch', input: `*** Begin Patch\n*** Add File: ${htmlPath}\n+<html />\n*** End Patch` } },
  { provider: 'codex', tool: { name: 'exec_command', input: { cmd: powershellWrite } } },
  { provider: 'codex', tool: { name: 'exec', input: `const cmd = ${JSON.stringify(powershellWrite)};\nstore("write",cmd);\ntext(await tools.exec_command({cmd,sandbox_permissions:"require_escalated",justification:"Write only the disposable HTML"}));` } },
  { provider: 'codex', tool: { name: 'exec', input: `text(await tools.exec_command({cmd:\`cat > '${htmlPath}' <<'EOF'\n<html />\nEOF\`}))` } },
  { provider: 'codex', tool: { name: 'exec', input: `const patch = ${JSON.stringify(`*** Begin Patch\n*** Add File: ${htmlPath}\n+<html />\n*** End Patch`)};\ntext(await tools.apply_patch(patch));` } },
  { provider: 'meta', tool: { name: 'exec_command', input: { cmd: `cat > '${htmlPath}' <<'EOF'\n<html />\nEOF` } } },
  { provider: 'antigravity', tool: { name: 'FILE_WRITE', input: { AbsolutePath: htmlPath } } },
];
for (const fixture of fixtures) {
  const detector = INSTALLED_APP_DETECTORS[fixture.provider];
  assert.equal(detector.supported, true, `${fixture.provider} detector supported`);
  const found = detector.supported ? detector.detect({ cwd: project, conversation: { title: null, messages: [{ role: 'assistant', text: '', toolUses: [fixture.tool] }] } }) : [];
  assert(found.some((entry) => entry.path === htmlPath && entry.origin === 'authored'), `${fixture.provider} authored HTML detected`);
}
const downloaded = INSTALLED_APP_DETECTORS.claude;
assert(downloaded.supported);
assert.equal(downloaded.detect({ cwd: project, conversation: { title: null, messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'Bash', input: { command: `curl https://example.test/app.html -o ${htmlPath}` } }] }] } })[0]?.origin, 'downloaded');
for (const provider of ['local', 'grok', 'kimi'] as const) assert.equal(INSTALLED_APP_DETECTORS[provider].supported, true);
console.log('PASS seven provider detectors and downloaded classification');
const { powershellAuthoredTargets } = await import('../lib/installed-apps/detectors/powershell-authoring');
const { execCommandLiteral } = await import('../lib/installed-apps/detectors/exec-command-literal');
for (const command of [
  "# [IO.File]::WriteAllText('dashboard.html','quoted')",
  "$html = Get-Content 'download.html'; [IO.File]::WriteAllText('dashboard.html', $html)",
  "$html = (Invoke-WebRequest https://example.test).Content; [IO.File]::WriteAllText('dashboard.html', $html)",
  "$html = 'literal'; Set-Variable html (Get-Content 'download.html'); [IO.File]::WriteAllText('dashboard.html', $html)",
  "Write-Output \"[IO.File]::WriteAllText('dashboard.html','quoted')\"",
  "[IO.File]::WriteAllText('dashboard.html', \"$unproven\")",
]) assert.deepEqual(powershellAuthoredTargets(command, project), [], 'unproven/read/download/comment strings never promote source');
assert.equal(execCommandLiteral(`const cmd = ${JSON.stringify(powershellWrite)}; text(cmd);`), null);
assert.equal(execCommandLiteral(`const cmd = ${JSON.stringify(powershellWrite)}; text(await tools.exec_command({cmd,workdir:"elsewhere"}));`), null);
assert.equal(execCommandLiteral('const cmd = `WriteAllText(${untrusted})`; text(await tools.exec_command({cmd}));'), null);
for (const command of [
  "Set-Content -LiteralPath 'dashboard.html' -Value '<html>authored</html>' -Encoding utf8",
  "'<html>authored</html>' | Set-Content -Path 'dashboard.html' -NoNewline",
  "$root = (Get-Location).Path; $file = Join-Path $root 'dashboard.html'; $html = '<html>' + [Environment]::NewLine + '</html>'; [IO.File]::WriteAllText($file, $html)",
]) assert.deepEqual(powershellAuthoredTargets(command, project), [htmlPath]);
for (const command of [
  "Get-Content 'download.html' | Set-Content -Path 'dashboard.html'",
  "Set-Content -Path 'dashboard.html' -Value $downloaded",
  "$html = '<html />'; Unknown-Mutator; Set-Content -Path 'dashboard.html' -Value $html",
  "[IO.File]::WriteAllText([IO.Path]::GetFullPath($unproven), '<html />')",
  "[IO.File]::WriteAllText([IO.Path]::GetFullPath('dashboard.html'), (Get-Content 'download.html'))",
  "Set-Location 'elsewhere'; [IO.File]::WriteAllText('dashboard.html', '<html />')",
]) assert.deepEqual(powershellAuthoredTargets(command, project), []);
assert.equal(execCommandLiteral(`text(await tools.exec_command({cmd:${JSON.stringify(powershellWrite)},max_output_tokens:3000}));`), powershellWrite);
assert.equal(execCommandLiteral(`text(await tools.exec_command({cmd:${JSON.stringify(powershellWrite)},shell:"bash"}));`), null);
// Physical Codex code-mode transcript: pragma and metadata precede cmd.
const pragma = '// @exec: {"yield_time_ms": 1000}\n';
const metadata = 'sandbox_permissions:"require_escalated",justification:"Write disposable HTML",';
const observedWrapper = `${pragma}text(await tools.exec_command({${metadata}cmd:${JSON.stringify(powershellWrite)},max_output_tokens:3000}));`;
assert.equal(execCommandLiteral(observedWrapper), powershellWrite);
assert.deepEqual(powershellAuthoredTargets(execCommandLiteral(observedWrapper)!, project), [htmlPath]);
for (const source of [
  observedWrapper + ' mutate();',
  `${pragma}text(await tools.exec_command({${metadata}cmd:untrusted}));`,
  `${pragma}text(await tools.exec_command({${metadata}workdir:"elsewhere",cmd:${JSON.stringify(powershellWrite)}}));`,
  `${pragma}text(await tools.exec_command({${metadata}cmd:${JSON.stringify(powershellWrite)},cmd:"echo overwritten"}));`,
  `${pragma}text(await tools.exec_command({${metadata}shell:"bash",cmd:${JSON.stringify(powershellWrite)}}));`,
]) assert.equal(execCommandLiteral(source), null, 'unknown code and execution context remain untrusted');
const wrappedDownload = `${pragma}text(await tools.exec_command({${metadata}cmd:"Invoke-WebRequest https://example.test -OutFile dashboard.html"}));`;
assert.deepEqual(powershellAuthoredTargets(execCommandLiteral(wrappedDownload)!, project), []);
const positionalWrite = "@'\n<html>authored</html>\n'@ | Set-Content -Encoding utf8 dashboard.html";
const parallelWrite = `${pragma}await Promise.allSettled([tools.web__run({open:[{ref_id:"https://example.test/docs"}],response_length:"short"}).then(text),tools.exec_command({cmd:${JSON.stringify(positionalWrite)},sandbox_permissions:"require_escalated",justification:"Write disposable source"}).then(text)])`;
assert.equal(execCommandLiteral(parallelWrite), positionalWrite);
assert.deepEqual(powershellAuthoredTargets(execCommandLiteral(parallelWrite)!, project), [htmlPath]);
for (const command of [
  "Get-Content downloaded.html | Set-Content -Encoding utf8 dashboard.html",
  "'<html>literal</html>' | Set-Content -Encoding utf8 $unproven",
  "'<html>literal</html>' | Set-Content -Encoding utf8 '*.html'",
  "'<html>literal</html>' | Set-Content -Encoding utf8 dashboard.html extra.html",
]) assert.deepEqual(powershellAuthoredTargets(command, project), []);
for (const source of [
  parallelWrite + '; mutate();',
  parallelWrite.replace('}).then(text)])', ',workdir:"elsewhere"}).then(text)])'),
  parallelWrite.replace('}).then(text)])', ',shell:"bash"}).then(text)])'),
  parallelWrite.replace('tools.web__run({open:[{ref_id:"https://example.test/docs"}],response_length:"short"})', 'tools.exec_command({cmd:"echo racing"})'),
  parallelWrite.replace('tools.web__run(', 'untrusted('),
]) assert.equal(execCommandLiteral(source), null, 'parallel dynamic/racing/context-changing calls remain opaque');
const pipelineMap = 'const files = {"dashboard.html":"<html>literal</html>"};\n'
  + 'const dirs = "New-Item -ItemType Directory -Force -Path src,electron,vendor/miniapp-cli-sdk | Out-Null";\n'
  + "const commands = Object.entries(files).map(([p,s])=>`@'\\n${s}\\n'@ | Set-Content -LiteralPath '${p}' -Encoding utf8`);\n"
  + 'const copy = ' + JSON.stringify("$sdkSource = 'C:/cortex/packages/miniapp-cli-sdk'\nforeach ($file in @('package.json','index.mjs','index.d.ts','provider-adapters.mjs','browser.mjs','browser.d.ts','sidecar.mjs','README.md','docs.html','LICENSE')) {\n  Copy-Item -LiteralPath (Join-Path $sdkSource $file) -Destination 'vendor/miniapp-cli-sdk'\n}") + ';\n'
  + 'text(await tools.exec_command({cmd:["$ErrorActionPreference = \'Stop\'",dirs,...commands,copy].join("\\n"),sandbox_permissions:"require_escalated",justification:"Write disposable source"}));';
assert.deepEqual(powershellAuthoredTargets(execCommandLiteral(pipelineMap)!, project), [htmlPath]);
for (const source of [
  pipelineMap.replace('${s}', '${downloaded}'),
  pipelineMap.replace("-Destination 'vendor/miniapp-cli-sdk'", "-Destination '.'"),
  pipelineMap.replace('...commands,copy', '...commands,untrusted'),
  pipelineMap.replace('"dashboard.html"', '"vendor/miniapp-cli-sdk/docs.html"'),
  pipelineMap.replace('"dashboard.html"', '"src/../vendor/miniapp-cli-sdk/docs.html"'),
  pipelineMap + ' overwrite();',
]) assert.equal(execCommandLiteral(source), null, 'only the observed literal mapper and SDK-copy template is trusted');
const mapWriter = "const files={\"index.html\":`<html>literal</html>`,\"package.json\":JSON.stringify({private:true},null,2)};\nstore(\"files\",files);\nconst cmd=Object.entries(files).map(([p,s])=>`[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath('${p}'))) | Out-Null\\n[IO.File]::WriteAllText([IO.Path]::GetFullPath('${p}'), @'\\n${s}\\n'@)`).join(\"\\n\");\ntext(await tools.exec_command({cmd}));";
const mapCommand = execCommandLiteral(mapWriter);
assert(mapCommand);
assert.deepEqual(powershellAuthoredTargets(mapCommand, project), [path.join(project, 'index.html')]);
for (const source of [
  mapWriter.replace('`<html>literal</html>`', 'await fetch(url)'),
  mapWriter.replace('`<html>literal</html>`', '`<html>${userInput}</html>`'),
  mapWriter.replace('"index.html"', '[userPath]'),
  mapWriter.replace('const cmd=', 'files["index.html"]=downloaded; const cmd='),
  mapWriter.replace('map(([p,s])=>', 'map(([p,s])=>evil(p,s)||'),
  mapWriter.replace('exec_command({cmd})', 'exec_command({cmd,workdir:"elsewhere"})'),
]) assert.equal(execCommandLiteral(source), null, 'dynamic file maps never become authoring evidence');
console.log('PASS literal PowerShell writes and bounded Codex wrapper provenance; downloaded/dynamic data stays unproven');

const { museStructuredArgs, parseMuseStructuredOutput } = await import('../lib/ai-trader-inference/adapters/muse');
assert.deepEqual(parseMuseStructuredOutput(JSON.stringify({ type: 'result', structuredData: { text: 'ok', toolCalls: [] } })), { text: 'ok', toolCalls: [] });
assert.throws(() => parseMuseStructuredOutput(`${JSON.stringify({ type: 'toolCall', name: 'bash' })}\n${JSON.stringify({ type: 'result', structuredData: { text: 'bad', toolCalls: [] } })}`), /forbidden tool/i);
assert.deepEqual(parseMuseStructuredOutput([
  JSON.stringify({ payload_type: 'runtime.command.accepted', payload: { kind: 'command_accepted' } }),
  JSON.stringify({ payload_type: 'run.terminal.completed', payload: { terminal: 'completed', text: '{"text":"ok","toolCalls":[]}' } }),
].join('\n')), { text: 'ok', toolCalls: [] });
assert.throws(() => parseMuseStructuredOutput(JSON.stringify({ payload_type: 'tool.call.started', payload: { name: 'bash' } })), /forbidden tool/i);
const museArgs = museStructuredArgs({ model: 'muse-spark-1.3', reasoning: 'medium', promptFile: '/private/prompt', schemaFile: '/private/schema' });
assert(!museArgs.includes('--permission-profile'), 'Muse args must not combine permission-profile with sandbox-network');
for (const required of ['--sandbox-network', '--disable-write', '--disable-shell', '--disable-web-tools', '--approval-mode']) {
  assert(museArgs.includes(required), `Muse args preserve ${required}`);
}
console.log('PASS Muse structured adapter accepts one schema result and rejects tool events');

const { parseAntigravityStructuredReply } = await import('../lib/ai-trader-inference/adapters/antigravity');
assert.deepEqual(parseAntigravityStructuredReply('{"text":"ok","toolCalls":[]}'), { text: 'ok', toolCalls: [] });
assert.throws(() => parseAntigravityStructuredReply('```json\n{"text":"bad","toolCalls":[]}\n```'), /one JSON object/i);
console.log('PASS Antigravity installed-app output accepts one strict JSON object only');

const { createInstalledAppSnapshot, persistInstalledAppSnapshot, resolveInstalledAppHtmlPath, vendorInstalledAppExternalAssets } = await import('../lib/installed-apps/snapshot');
const snapshot = createInstalledAppSnapshot(htmlPath);
assert.equal(snapshot.title, 'Signal Board');
assert.deepEqual(snapshot.externalOrigins, ['https://cdn.example']);
assert.match(snapshot.html, /\.\/assets\/[a-f0-9]{64}\.css/);
assert.equal(snapshot.projectFiles, undefined, 'a legacy direct-asset app keeps the flat snapshot layout');
const legacyDigest = createHash('sha256').update(snapshot.html);
for (const asset of snapshot.assets) legacyDigest.update('\0').update(asset.name).update('\0').update(asset.bytes);
assert.equal(snapshot.hash, legacyDigest.digest('hex'), 'legacy HTML/assets retain the pre-project hash contract');

const multiRoot = path.join(project, 'multi-file-counter');
for (const directory of ['styles', 'app', 'assets']) fs.mkdirSync(path.join(multiRoot, directory), { recursive: true });
const multiEntry = path.join(multiRoot, 'index.html');
fs.writeFileSync(multiEntry, '<!doctype html><title>Project Counter</title><link rel="stylesheet" href="./styles/base.css"><img src="./assets/counter.svg"><button id="increment">+</button><output id="count">0</output><output id="square">0</output><script type="module" src="./app/main.js"></script>');
fs.writeFileSync(path.join(multiRoot, 'styles', 'base.css'), '@import "./theme.css"; body{background:var(--bg) url(../assets/counter.svg)}');
fs.writeFileSync(path.join(multiRoot, 'styles', 'theme.css'), ':root{--bg:#111827}');
fs.writeFileSync(path.join(multiRoot, 'app', 'main.js'), "import { increment } from './state.js'; const worker = new Worker('./worker.js', { type: 'module' }); document.querySelector('#increment').onclick=()=>worker.postMessage(increment());");
fs.writeFileSync(path.join(multiRoot, 'app', 'state.js'), 'let value=0; export const increment=()=>++value;');
fs.writeFileSync(path.join(multiRoot, 'app', 'worker.js'), 'self.onmessage=({data})=>self.postMessage(data*data);');
fs.writeFileSync(path.join(multiRoot, 'assets', 'counter.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h8v8H0z"/></svg>');
const projectSnapshot = createInstalledAppSnapshot(multiEntry, { projectRoot: multiRoot });
assert.deepEqual(projectSnapshot.projectFiles?.map((file) => file.path), [
  'app/main.js', 'app/state.js', 'app/worker.js', 'assets/counter.svg', 'index.html', 'styles/base.css', 'styles/theme.css',
]);
assert.match(projectSnapshot.html, /\/project\/styles\/base\.css/);
assert.match(projectSnapshot.html, /\/project\/app\/main\.js/);
const projectFileText = new Map(projectSnapshot.projectFiles?.map((file) => [file.path, file.bytes.toString('utf8')]));
assert.match(projectFileText.get('styles/base.css') || '', /\/project\/styles\/theme\.css/);
assert.match(projectFileText.get('styles/base.css') || '', /\/project\/assets\/counter\.svg/);
assert.match(projectFileText.get('app/main.js') || '', /\/project\/app\/state\.js/);
assert.match(projectFileText.get('app/main.js') || '', /\/project\/app\/worker\.js/);
persistInstalledAppSnapshot(projectSnapshot);
const projectManifest = JSON.parse(fs.readFileSync(path.join(process.env.CORTEX_INSTALLED_APPS_DIR!, 'snapshots', projectSnapshot.hash, 'manifest.json'), 'utf8'));
assert.equal(projectManifest.version, 2);
assert.equal(projectManifest.projectFiles.length, 7);
fs.mkdirSync(path.join(multiRoot, 'data'), { recursive: true });
fs.writeFileSync(path.join(multiRoot, 'data', 'catalog.json'), '{"items":[1]}');
const includedSnapshot = createInstalledAppSnapshot(multiEntry, { projectRoot: multiRoot, include: ['data/catalog.json'] });
assert(includedSnapshot.projectFiles?.some((file) => file.path === 'data/catalog.json'), 'exact manifest includes join the project graph');
assert.throws(() => createInstalledAppSnapshot(multiEntry, { projectRoot: multiRoot, include: ['data/missing.json'] }), /unavailable/);
console.log('PASS recursive hosted CSS, ESM, Worker and asset graph preserves layout while legacy hashes stay stable');
const outside = path.join(root, 'outside.html');
fs.writeFileSync(outside, '<h1>Outside</h1>');
const link = path.join(project, 'linked.html');
try {
  fs.symlinkSync(outside, link);
  assert.throws(() => resolveInstalledAppHtmlPath(link), /non-symlink/);
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
}
console.log('PASS content-addressed snapshot, local asset rewrite, external-origin inventory, symlink refusal');

persistInstalledAppSnapshot(snapshot);
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request) => {
  assert.equal(String(input), 'https://cdn.example/app.js');
  return new Response('window.frozen = true;', { status: 200, headers: { 'content-type': 'text/javascript' } });
}) as typeof fetch;
const vendored = await vendorInstalledAppExternalAssets(snapshot.hash, snapshot.externalOrigins);
globalThis.fetch = originalFetch;
assert.notEqual(vendored.hash, snapshot.hash);
assert.doesNotMatch(vendored.html, /https:\/\/cdn\.example\/app\.js/);
assert.match(vendored.html, /\.\/assets\/[a-f0-9]{64}\.js/);
await assert.rejects(vendorInstalledAppExternalAssets(snapshot.hash, ['http://127.0.0.1:8080']), /approved HTTPS origin|Private and local hosts/);
console.log('PASS level-3 external executable asset vendoring changes the content hash');

conversation = { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'Write', input: { file_path: htmlPath } }] }] };
const { inspectInstalledAppSource, installArtifactAsApp, uninstallArtifactApp } = await import('../lib/installed-apps/service');
const { saveInstalledApp, readInstalledApp, pruneInstalledAppSnapshot } = await import('../lib/installed-apps/store');
const projectLocation = inspectInstalledAppSource({ provider: 'claude', slug: 'fixture', sessionId: 'session-project', path: htmlPath });
assert.equal(projectLocation.location.inProject, true);
assert.equal(projectLocation.location.requiresProjectCopy, false, 'a Project outside Home installs directly');
const { resolveMiniAppProjectAssociation, readMiniAppProjectAssociations } = await import('../lib/installed-apps/project-associations');
const bootstrappedProject = resolveMiniAppProjectAssociation({ provider: 'claude', slug: 'fixture', sessionId: 'session-project' });
assert.equal(bootstrappedProject?.association.path, fs.realpathSync(htmlPath));
const crossSessionProject = resolveMiniAppProjectAssociation({ provider: 'claude', slug: 'fixture', sessionId: 'another-session' });
assert.equal(crossSessionProject?.association.path, fs.realpathSync(htmlPath));
assert.equal(crossSessionProject?.association.source.sessionId, 'session-project');
assert.equal(readMiniAppProjectAssociations().projects.length, 1);
if (process.platform !== 'win32') {
  assert.equal(fs.statSync(path.join(process.env.CORTEX_INSTALLED_APPS_DIR!, 'projects.json')).mode & 0o777, 0o600);
}
console.log('PASS full-transcript bootstrap persists a verified Mini App project association and resolves it across sessions in the same cwd');

// A later session that edits an app's other files but only presents its entry HTML
// keeps the authored origin; a bare link, an unrelated write and a download do not.
const projectEdit = { name: 'Write', input: { file_path: path.join(multiRoot, 'app', 'state.js') } };
const presentEntry = `Open ${multiEntry} to try it.`;
const inspectMulti = (messages: Conversation['messages'], sessionId: string) => {
  conversation = { title: 'fixture', messages };
  return inspectInstalledAppSource({ provider: 'claude', slug: 'fixture', sessionId, path: multiEntry });
};
const editedProject = inspectMulti([{ role: 'assistant', text: presentEntry, toolUses: [projectEdit] }], 'session-edit');
assert.equal(editedProject.source.origin, 'authored', 'an edit inside the project authors the presented entry');
assert.match(editedProject.evidence, /project-edit$/);
assert.equal(inspectMulti([{ role: 'assistant', text: presentEntry }], 'session-link').source.origin, 'downloaded', 'a bare link proves nothing');
assert.equal(inspectMulti([{ role: 'assistant', text: presentEntry, toolUses: [{ name: 'Write', input: { file_path: outside } }] }], 'session-unrelated').source.origin, 'downloaded', 'a write outside the project proves nothing');
assert.equal(inspectMulti([{ role: 'assistant', text: presentEntry, toolUses: [{ name: 'Bash', input: { command: `curl -o ${multiEntry} https://example.com/index.html` } }, projectEdit] }], 'session-download').source.origin, 'downloaded', 'a downloaded entry stays downloaded');
const { detectFileWrites } = await import('../lib/installed-apps/detectors/shared');
const codexPatch = '*** Begin Patch\\n*** Update File: app/state.js\\n@@\\n-a\\n+b\\n*** Add File: src/cli-sidecar.mjs\\n+x\\n*** End Patch';
assert.deepEqual(detectFileWrites({
  provider: 'codex',
  cwd: multiRoot,
  conversation: { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'exec', input: { cmd: `tools.apply_patch("${codexPatch}")` } }] }] },
  writeTool: /^(?:apply_patch|write_file|edit_file)$/i,
  commandTool: /^(?:exec|exec_command|shell|command_execution)$/i,
}).sort(), [path.join(multiRoot, 'app', 'state.js'), path.join(multiRoot, 'src', 'cli-sidecar.mjs')].sort(), 'a Codex patch inside an exec wrapper lists every file it touches');
const inlineWriter = (cmd: string) => detectFileWrites({
  provider: 'codex',
  cwd: multiRoot,
  conversation: { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'exec', input: `text(await tools.exec_command({cmd:\`${cmd}\`}))` }] }] },
  writeTool: /^(?:apply_patch|write_file|edit_file)$/i,
  commandTool: /^(?:exec|exec_command|shell|command_execution)$/i,
}).map((file) => path.relative(multiRoot, file).split(path.sep).join('/')).sort();
assert.deepEqual(inlineWriter("python3 - <<'PY'\nfrom pathlib import Path\nPath('app/state.js').write_text('x')\nPY"), ['app/state.js'], 'an inline Python writer lists its target');
assert.deepEqual(inlineWriter("sed -i '' 's/a/b/' app/main.js"), ['app/main.js']);
assert.deepEqual(inlineWriter('cat app/main.js 2>&1 | head -5; ls styles/base.css'), [], 'reading files is not writing them');
assert.deepEqual(inlineWriter('curl -s https://example.com/lib.js | head'), [], 'a URL is not a project file');
console.log('PASS editing a project in a later session keeps its entry authored, links, unrelated writes and downloads do not');

const externalDirectory = path.join(root, 'external-source');
fs.mkdirSync(externalDirectory);
const externalHtmlPath = path.join(externalDirectory, 'outside.html');
fs.writeFileSync(externalHtmlPath, '<!doctype html><title>Outside Project</title><h1>Relocate me</h1>');
conversation = { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'Write', input: { file_path: externalHtmlPath } }] }] };
const externalInspection = inspectInstalledAppSource({ provider: 'claude', slug: 'fixture', sessionId: 'session-external', path: externalHtmlPath });
assert.equal(externalInspection.location.inProject, false);
assert.equal(externalInspection.location.inHome, false);
assert.equal(externalInspection.location.requiresProjectCopy, true);
assert.throws(
  () => installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-external', path: externalHtmlPath }),
  /Save this app to the current project/,
);
const relocated = installArtifactAsApp({
  provider: 'claude', slug: 'fixture', sessionId: 'session-external', path: externalHtmlPath, projectCopyConfirmed: true,
});
assert(relocated.source.projectCopyPath?.startsWith(`${fs.realpathSync(project)}${path.sep}`));
assert.equal(fs.readFileSync(relocated.source.projectCopyPath!, 'utf8'), externalInspection.snapshot.html);
const relocatedAgain = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-external', path: externalHtmlPath });
assert.equal(relocatedAgain.source.projectCopyPath, relocated.source.projectCopyPath, 'unchanged update reuses its confirmed immutable Project copy');
assert.equal(relocatedAgain.revision, relocated.revision);
uninstallArtifactApp(relocatedAgain.id);
assert(fs.existsSync(relocated.source.projectCopyPath!), 'uninstall keeps the user-confirmed Project copy');
console.log('PASS outside-Project/Home sources require confirmation and persist an immutable Project copy');

conversation = { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'Write', input: { file_path: htmlPath } }] }] };
const installed = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: htmlPath });
assert.equal(installed.grant.level, 1);
assert.equal(installed.revision, 1);
saveInstalledApp({ ...installed, grant: { level: 3, hash: installed.snapshotHash, noPromptActions: ['files.read'] } });
fs.writeFileSync(htmlPath, '<!doctype html><title>Signal Board v2</title><h1>Changed</h1>');
const updated = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: htmlPath });
assert.notEqual(updated.snapshotHash, installed.snapshotHash);
assert.equal(updated.revision, 2);
assert.equal(updated.sourceHash, updated.snapshotHash);
assert.deepEqual(updated.grant, { level: 1, hash: updated.snapshotHash, noPromptActions: [] });
assert.throws(() => saveInstalledApp({ ...updated, source: { ...updated.source, origin: 'downloaded' }, grant: { level: 3, hash: updated.snapshotHash, noPromptActions: [] } }), /Downloaded apps/);
const renamedPath = path.join(project, 'dashboard-v3.html');
fs.writeFileSync(renamedPath, '<!doctype html><title>Signal Board</title><h1>Version three</h1>');
conversation = { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [
  { name: 'Write', input: { file_path: htmlPath } },
  { name: 'Write', input: { file_path: renamedPath } },
] }] };
const renamed = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: renamedPath, updateAppId: updated.id });
assert.equal(renamed.id, updated.id);
assert.equal(renamed.revision, 3);
assert.equal(renamed.source.path, fs.realpathSync(renamedPath));
const separatePath = path.join(project, 'dashboard-v4.html');
fs.writeFileSync(separatePath, '<!doctype html><title>Signal Board</title><h1>Separate install</h1>');
conversation.messages[0]!.toolUses!.push({ name: 'Write', input: { file_path: separatePath } });
const separate = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: separatePath });
assert.notEqual(separate.id, renamed.id);
assert.equal(separate.revision, 1);
const { relatedInstalledApps, suggestedInstalledAppUpdate } = await import('../lib/installed-apps/versioning');
const related = relatedInstalledApps([renamed, separate], { provider: 'claude', sessionId: 'session-1', path: path.join(project, 'dashboard-v5.html') });
assert.equal(suggestedInstalledAppUpdate(related, { title: 'Signal Board', path: path.join(project, 'dashboard-v5.html') }), null, 'ambiguous matching revisions require user selection');
const snapshotDirectory = path.join(process.env.CORTEX_INSTALLED_APPS_DIR!, 'snapshots', renamed.snapshotHash);
assert(fs.existsSync(snapshotDirectory));
uninstallArtifactApp(separate.id);
uninstallArtifactApp(renamed.id);
assert.equal(readInstalledApp(renamed.id), null);
assert.equal(fs.existsSync(snapshotDirectory), false);
console.log('PASS same-path and renamed-source revisions, explicit separate install, grant reset and snapshot cleanup');

const directLlmPath = path.join(project, 'direct-llm.html');
fs.writeFileSync(directLlmPath, '<input type="password" aria-label="API key"><script>fetch("http://localhost:11434/v1/chat/completions")</script>');
conversation = { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'Write', input: { file_path: directLlmPath } }] }] };
assert.throws(() => installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: directLlmPath }), /window\.cortexApp\.llm\.invoke/);
const externalLlmRoot = path.join(project, 'external-llm');
fs.mkdirSync(externalLlmRoot);
const externalLlmPath = path.join(externalLlmRoot, 'index.html');
fs.writeFileSync(externalLlmPath, '<!doctype html><title>External LLM</title><script src="./main.js"></script>');
fs.writeFileSync(path.join(externalLlmRoot, 'main.js'), 'fetch("http://localhost:11434/v1/chat/completions", {headers:{"x-api-key":"secret"}})');
conversation = { title: 'fixture', messages: [{ role: 'assistant', text: '', toolUses: [{ name: 'Write', input: { file_path: externalLlmPath } }] }] };
assert.throws(() => installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-external-llm', path: externalLlmPath }), /window\.cortexApp\.llm\.invoke/);
const { inspectInstalledAppLlmIntegration } = await import('../lib/installed-apps/llm-integration');
const ordinaryStorage = inspectInstalledAppLlmIntegration('<script>const storageKey="reminders.v1"; localStorage.getItem(storageKey); localStorage.setItem(storageKey,"ok")</script>');
assert.equal(ordinaryStorage.requestsDirectCredentials, false, 'an ordinary storageKey must not be classified as an API key');
assert.equal(ordinaryStorage.manualCredentialFallback, false);
assert.equal(ordinaryStorage.blocked, false, 'ordinary localStorage must remain installable');
for (const [label, markup] of [
  ['visible text', '<pre>window.cortexApp.llm.invoke({})</pre>'],
  ['JavaScript comment', '<script>/* window.cortexApp.llm.invoke({}) */</script>'],
  ['JavaScript string', '<script>const example="window.cortexApp.llm.invoke({})"</script>'],
  ['regular expression', '<script>const example=/window\\.cortexApp\\.llm\\.invoke\\(\\)/</script>'],
] as const) assert.equal(inspectInstalledAppLlmIntegration(markup).usesCortexBridge, false, `${label} must not create fake bridge authority`);
assert.equal(inspectInstalledAppLlmIntegration('<script>window.cortexApp?.llm?.invoke({})</script>').usesCortexBridge, true);
assert.equal(inspectInstalledAppLlmIntegration('<script>const app=window.cortexApp; app.llm.invoke({})</script>').usesCortexBridge, true);
assert.equal(inspectInstalledAppLlmIntegration('<button onclick="window.cortexApp.llm.invoke({})">Ask</button>').usesCortexBridge, true);
const aliasedNotifications = inspectInstalledAppLlmIntegration('<script>const app=window.cortexApp; app.permissions.request(2); app.notifications.show({title:"ok",body:"ok"})</script>');
assert.equal(aliasedNotifications.usesCortexNotifications, true, 'a bounded alias of window.cortexApp must retain notification bridge provenance');
const bridgeLlmPath = path.join(project, 'bridge-llm.html');
fs.writeFileSync(bridgeLlmPath, '<script>window.cortexApp.llm.invoke({threadId:"a",runId:"b",messages:[{role:"user",content:"hi"}],tools:[]})</script>');
conversation.messages[0]!.toolUses!.push({ name: 'Write', input: { file_path: bridgeLlmPath } });
const bridgeApp = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: bridgeLlmPath });
assert.equal(bridgeApp.llmProvider, undefined, 'new miniapps use Cortex shared AG-UI instead of persisting a provider gate');
assert.equal(inspectInstalledAppLlmIntegration(fs.readFileSync(bridgeLlmPath, 'utf8')).manualCredentialFallback, false);
const nativeInstalledAppStore = require('../electron/installed-app-store.js');
assert.equal(nativeInstalledAppStore.snapshotUsesCortexLlm(process.env.CORTEX_INSTALLED_APPS_DIR!, bridgeApp), true, 'native host shows the source-project button for a Cortex LLM snapshot');
assert.equal(nativeInstalledAppStore.snapshotUsesCortexLlm(process.env.CORTEX_INSTALLED_APPS_DIR!, installed), false, 'ordinary snapshots do not receive a source-project button');
const falseBridgePath = path.join(project, 'bridge-example-only.html');
fs.writeFileSync(falseBridgePath, '<!doctype html><title>Bridge docs</title><pre>window.cortexApp.llm.invoke({})</pre><script>const example="window.cortexApp.llm.invoke({})"</script>');
const falseBridgeSnapshot = createInstalledAppSnapshot(falseBridgePath);
persistInstalledAppSnapshot(falseBridgeSnapshot);
assert.equal(nativeInstalledAppStore.snapshotUsesCortexLlm(process.env.CORTEX_INSTALLED_APPS_DIR!, { snapshotHash: falseBridgeSnapshot.hash }), false, 'text and string examples never receive the host backlink');
const aliasBridgePath = path.join(project, 'bridge-alias.html');
fs.writeFileSync(aliasBridgePath, '<!doctype html><title>Alias bridge</title><script>const app=window.cortexApp; app?.llm?.invoke({})</script>');
const aliasBridgeSnapshot = createInstalledAppSnapshot(aliasBridgePath);
persistInstalledAppSnapshot(aliasBridgeSnapshot);
assert.equal(nativeInstalledAppStore.snapshotUsesCortexLlm(process.env.CORTEX_INSTALLED_APPS_DIR!, { snapshotHash: aliasBridgeSnapshot.hash }), true, 'alias plus optional chaining retains the host backlink');
pruneInstalledAppSnapshot(falseBridgeSnapshot.hash);
pruneInstalledAppSnapshot(aliasBridgeSnapshot.hash);
const legacyBridgeApp = saveInstalledApp({ ...bridgeApp, llmProvider: 'antigravity' });
assert.equal(readInstalledApp(bridgeApp.id)?.llmProvider, 'antigravity', 'legacy provider state remains readable during migration');
const { installedAppAgUiGateway, revokeInstalledAppAgUiGateway } = await import('../lib/installed-apps/ag-ui-gateway');
const unifiedSelection = { provider: 'codex' as const, model: 'fixture', reasoning: 'medium' as const };
const unifiedGateway = installedAppAgUiGateway(bridgeApp.id, {
  selection: () => unifiedSelection,
  run: async () => ({ selection: unifiedSelection, text: 'shared gate', toolCalls: [] }),
});
const unifiedResult = await unifiedGateway.complete({
  threadId: 'mini-thread', runId: 'mini-run', messages: [{ role: 'user', content: 'hello' }], tools: [],
});
assert.equal(unifiedResult.text, 'shared gate');
assert.deepEqual(unifiedResult.events.map((event) => event.type), [
  'RUN_STARTED', 'CUSTOM', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_FINISHED',
]);
assert.equal(installedAppAgUiGateway(bridgeApp.id), unifiedGateway, 'one miniapp reuses one shared concurrency/cancellation gateway');
revokeInstalledAppAgUiGateway(bridgeApp.id);

const sourceMiniAppProject = path.join(root, 'RemindMeMiniApp');
fs.mkdirSync(sourceMiniAppProject, { recursive: true });
const {
  installedAppConversationProjectName,
  latestInstalledAppConversation,
  readInstalledAppConversation,
  recordInstalledAppConversation,
} = await import('../lib/installed-apps/conversations');
const { withInstalledAppConversations } = await import('../lib/engines/installed-app-conversations');
const { isInstalledAppConversationSessionId } = await import('../lib/installed-apps/conversation-id');
const { localSessionReadOnly } = await import('../components/session-workspace/localSessionReadOnly');
assert.equal(installedAppConversationProjectName(sourceMiniAppProject, 'Reminder'), 'RemindMeLLM');
assert.equal(nativeInstalledAppStore.latestAppConversation(process.env.CORTEX_INSTALLED_APPS_DIR!, bridgeApp.id), null,
  'an LLM-capable snapshot has no conversation backlink before its first successful invoke');
const appConversationRequest = {
  threadId: 'reminder-thread', runId: 'reminder-run-1',
  messages: [{ role: 'user', content: 'Remind me to call Mum tomorrow.' }], tools: [],
};
const appConversationResult = {
  selection: { provider: 'codex' as const, model: 'fixture-codex', reasoning: 'medium' as const },
  text: 'Reminder saved for tomorrow.', toolCalls: [],
};
const firstAppConversation = await recordInstalledAppConversation({
  app: bridgeApp, sourceProject: sourceMiniAppProject, request: appConversationRequest, result: appConversationResult,
});
assert.equal(firstAppConversation.cwd, path.join(fs.realpathSync(sourceMiniAppProject), 'llmInvoke'));
assert.equal(firstAppConversation.projectName, 'RemindMeLLM');
assert.equal(firstAppConversation.slug.includes('llmInvoke'), true);
assert.equal(isInstalledAppConversationSessionId(firstAppConversation.sessionId), true);
assert.equal(firstAppConversation.transcriptPath.startsWith(path.join(firstAppConversation.cwd, '.cortex', 'app-conversations') + path.sep), true);
assert.equal(latestInstalledAppConversation(bridgeApp.id)?.sessionId, firstAppConversation.sessionId);
assert.equal(nativeInstalledAppStore.latestAppConversation(process.env.CORTEX_INSTALLED_APPS_DIR!, bridgeApp.id)?.sessionId, firstAppConversation.sessionId,
  'native Settings and standalone launchers resolve the persisted runtime conversation, not the authoring session');
assert.deepEqual(readInstalledAppConversation('codex', firstAppConversation.slug, firstAppConversation.sessionId)?.conversation.messages.map((message) => [message.role, message.text]), [
  ['user', 'Remind me to call Mum tomorrow.'],
  ['assistant', 'Reminder saved for tomorrow.'],
]);
await recordInstalledAppConversation({
  app: bridgeApp, sourceProject: sourceMiniAppProject, request: appConversationRequest, result: appConversationResult,
});
assert.equal(readInstalledAppConversation('codex', firstAppConversation.slug, firstAppConversation.sessionId)?.conversation.messages.length, 2,
  'retrying the same AG-UI run id is idempotent');
await recordInstalledAppConversation({
  app: bridgeApp,
  sourceProject: sourceMiniAppProject,
  request: { ...appConversationRequest, runId: 'reminder-run-2', messages: [{ role: 'user', content: 'Move it to 9am.' }] },
  result: { ...appConversationResult, text: 'Moved to 9am.' },
});
assert.equal(readInstalledAppConversation('codex', firstAppConversation.slug, firstAppConversation.sessionId)?.conversation.messages.length, 4,
  'later runs in the same app/provider/thread append to one durable conversation');
const secondThread = await recordInstalledAppConversation({
  app: bridgeApp,
  sourceProject: sourceMiniAppProject,
  request: { ...appConversationRequest, threadId: 'second-thread', runId: 'second-thread-run' },
  result: appConversationResult,
});
assert.notEqual(secondThread.sessionId, firstAppConversation.sessionId, 'a new AG-UI thread creates a new conversation');
const claudeConversation = await recordInstalledAppConversation({
  app: bridgeApp,
  sourceProject: sourceMiniAppProject,
  request: { ...appConversationRequest, runId: 'claude-run' },
  result: { ...appConversationResult, selection: { provider: 'claude' as const, model: 'fixture-claude', reasoning: 'medium' as const } },
});
assert.notEqual(claudeConversation.sessionId, firstAppConversation.sessionId, 'switching provider keeps provider-native project lists unambiguous');
assert.equal(latestInstalledAppConversation(bridgeApp.id)?.sessionId, claudeConversation.sessionId,
  'app-wide serialization gives Settings and launcher navigation one strict latest conversation');
assert.equal(nativeInstalledAppStore.latestAppConversation(process.env.CORTEX_INSTALLED_APPS_DIR!, bridgeApp.id)?.sessionId, claudeConversation.sessionId);
const fakeCodexEngine = {
  kind: 'codex' as const,
  listProjects: () => [],
  readSession: () => { throw new Error('base engine must not read an app conversation'); },
  runTurn: async () => ({ slug: 'base', sessionId: 'base', reply: '' }),
  getProjectDirectory: () => null,
  getSessionFilePath: () => null,
};
const appConversationEngine = withInstalledAppConversations(fakeCodexEngine);
const appProject = appConversationEngine.listProjects().find((candidate) => candidate.slug === firstAppConversation.slug);
assert.equal(appProject?.label, 'RemindMeLLM');
assert.equal(appProject?.sessions.some((session) => session.sessionId === firstAppConversation.sessionId), true);
assert.equal(appConversationEngine.getProjectDirectory?.(firstAppConversation.slug), firstAppConversation.cwd);
assert.equal(appConversationEngine.readSession(firstAppConversation.slug, firstAppConversation.sessionId).messages.length, 4);
await assert.rejects(appConversationEngine.runTurn({ slug: firstAppConversation.slug, sessionId: firstAppConversation.sessionId, prompt: 'wrong path' }), /read-only/);
const codexReadOnly = localSessionReadOnly('codex');
assert.equal(typeof codexReadOnly === 'function' && codexReadOnly({ sessionId: firstAppConversation.sessionId }), true);
assert.equal(typeof codexReadOnly === 'function' && codexReadOnly({ sessionId: 'normal-session' }), false);
const taskActivationSource = fs.readFileSync(path.join(process.cwd(), 'components', 'session-workspace', 'hooks', 'useTaskNotificationActivation.ts'), 'utf8');
assert.match(taskActivationSource, /isInstalledAppConversationSessionId\(identity\.sessionId\) \? undefined : url/,
  'native Open conversation activation must omit sendUrl so the Cortex composer stays read-only');
console.log('PASS miniapp LLM runs persist as read-only child-project conversations with idempotent app/provider/thread identity');
uninstallArtifactApp(legacyBridgeApp.id);

const fallbackLlmPath = path.join(project, 'fallback-llm.html');
fs.writeFileSync(fallbackLlmPath, '<input type="password" aria-label="OpenAI API key"><script>async function ask(v){if(window.cortexApp?.llm?.invoke)return window.cortexApp.llm.invoke(v);return fetch("https://api.openai.com/v1/chat/completions",{method:"POST"})}</script>');
conversation.messages[0]!.toolUses!.push({ name: 'Write', input: { file_path: fallbackLlmPath } });
const fallbackInspection = inspectInstalledAppLlmIntegration(fs.readFileSync(fallbackLlmPath, 'utf8'));
assert.equal(fallbackInspection.usesCortexBridge, true);
assert.equal(fallbackInspection.requestsDirectCredentials, true);
assert.equal(fallbackInspection.callsDirectModelEndpoint, true);
assert.equal(fallbackInspection.manualCredentialFallback, true);
assert.equal(fallbackInspection.blocked, false, 'AG-UI-first apps may offer an explicit manual-key fallback');
const fallbackApp = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: fallbackLlmPath });
uninstallArtifactApp(fallbackApp.id);
const miniappUi = ['InstallAsAppButton.tsx', 'useInstallAsAppState.ts', 'InstallAppIdentityFields.tsx', 'NativeSetupSteps.tsx', 'NativeSourcePreflight.tsx', 'InstallAppNotices.tsx']
  .map((file) => fs.readFileSync(path.join(process.cwd(), 'components', 'installed-apps', file), 'utf8'))
  .join('\n');
assert.doesNotMatch(miniappUi, /Model provider|llmProvider/, 'miniapp install UI must not grow a second provider selector');
const miniappLlmRoute = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'installed-apps', '[id]', 'llm', 'route.ts'), 'utf8');
assert.match(miniappLlmRoute, /installedAppAgUiGateway/, 'native miniapp LLM route must delegate to the shared gateway');
assert.doesNotMatch(miniappLlmRoute, /installedAppAgUiRuntimeFor|appAgUiRuntimeFor/, 'native miniapp route must not select a private provider runtime');
console.log('PASS direct-key-only apps are blocked while AG-UI-first apps may offer explicit manual-key fallback');

const browserNotificationPath = path.join(project, 'browser-notification.html');
fs.writeFileSync(browserNotificationPath, '<button onclick="Notification.requestPermission()">Notify</button><script>new Notification("wrong path")</script>');
conversation.messages[0]!.toolUses!.push({ name: 'Write', input: { file_path: browserNotificationPath } });
assert.throws(() => installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: browserNotificationPath }), /browser notifications|level 2/i);
const nativeNotificationPath = path.join(project, 'native-notification.html');
fs.writeFileSync(nativeNotificationPath, '<button onclick="window.cortexApp.permissions.request(2)">Notify</button><script>window.cortexApp.notifications.show({title:"ok",body:"ok"})</script>');
conversation.messages[0]!.toolUses!.push({ name: 'Write', input: { file_path: nativeNotificationPath } });
const notificationApp = installArtifactAsApp({ provider: 'claude', slug: 'fixture', sessionId: 'session-1', path: nativeNotificationPath });
uninstallArtifactApp(notificationApp.id);
console.log('PASS browser Notification/alert path is blocked and native level-2 bridge path installs');

const { generateInstalledAppIcon, installedAppIconSummary } = await import('../lib/installed-apps/icon-generation');
assert.doesNotMatch(installedAppIconSummary({ ...snapshot, html: '<style>secret</style><script>hidden()</script><h1>Visible board</h1>' }), /secret|hidden/);
const generatedIcon = await generateInstalledAppIcon({
  title: 'Signal Board', snapshot, signal: new AbortController().signal,
  runner: {
    selection: () => ({ provider: 'claude', model: 'fixture', reasoning: 'medium' }),
    run: async () => ({
      selection: { provider: 'claude', model: 'fixture', reasoning: 'medium' }, text: null,
      toolCalls: [{ id: 'icon', name: 'design_app_icon', arguments: { background: '#112233', accent: '#aabbcc', glyph: 'SB', symbol: 'chart' } }],
    }),
  },
});
assert.deepEqual(generatedIcon.icon, { background: '#112233', accent: '#aabbcc', glyph: 'SB', symbol: 'chart' });
const { AiTraderInferenceError } = await import('../lib/ai-trader-inference/errors');
await assert.rejects(generateInstalledAppIcon({
  title: 'Signal Board', snapshot, signal: new AbortController().signal,
  runner: {
    selection: () => ({ provider: 'codex', model: 'fixture', reasoning: 'medium' }),
    run: async () => { throw new AiTraderInferenceError('quota_exhausted', 'The provider reported a quota or rate limit.'); },
  },
}), (error: any) => error?.code === 'installed_app_icon_quota_exhausted' && error?.status === 429 && /quota|rate limit/i.test(error.message));
console.log('PASS bounded AI icon design strips executable HTML and validates motif/color output');

const nativeStore = require('../electron/installed-app-store.js');
const authoredRecord = { ...updated, source: { ...updated.source, origin: 'authored' }, grant: { level: 3, hash: updated.snapshotHash, noPromptActions: [] } };
const csp = nativeStore.contentSecurityPolicy(authoredRecord);
assert.match(csp, /script-src 'self' 'unsafe-inline'/);
assert.doesNotMatch(csp, /script-src[^;]*cdn\.example/);
assert.match(csp, /connect-src 'self'/);
const preload = fs.readFileSync(path.join(process.cwd(), 'electron', 'installed-app-preload.js'), 'utf8');
assert.match(preload, /llm-invoke/);
assert.match(preload, /installed-app:permission-request/);
assert.match(preload, /installed-app:notification-show/);
assert.match(preload, /installed-app:source-project-info/);
assert.match(preload, /installed-app:open-source-project/);
assert.match(preload, /installed-app:source-project-available/);
assert.match(preload, /installed-app:storage/);
assert.match(preload, /callbackOrTransaction/);
assert.match(preload, /data-cortex-source-project/);
assert.doesNotMatch(preload, /require\(['"](?:fs|node:fs|child_process|node:child_process)['"]\)/);
const mainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'installed-app-main.js'), 'utf8');
assert.match(mainSource, /installed-app:permission-request/);
assert.match(mainSource, /input\?\.level !== 2/);
assert.match(mainSource, /Full computer access is managed from Cortex Settings/);
assert.match(mainSource, /handleSourceDeepLink/);
assert.match(mainSource, /installed-apps:open-source-conversation/);
assert.match(mainSource, /installed-apps:project/);
assert.match(mainSource, /createInstalledAppPortableStorage/);
assert.match(mainSource, /portableStorage\.remove\(record\.id\)/);
const installedAppsSettingsSource = fs.readFileSync(path.join(process.cwd(), 'components', 'installed-apps', 'InstalledAppsSection.tsx'), 'utf8');
assert.match(installedAppsSettingsSource, /sourceConversationAvailable/);
assert.match(installedAppsSettingsSource, /t\('openConversation'\)/);
assert.equal(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'messages', 'en.json'), 'utf8')).installedApps.openConversation, 'Open conversation');
assert.match(installedAppsSettingsSource, /openSourceConversation/);
assert.doesNotMatch(installedAppsSettingsSource, /bridge\.uninstall/, 'uninstalling lives in the toolbar’s app list');
assert.match(fs.readFileSync(path.join(process.cwd(), 'components', 'session-apps', 'useMiniAppRuns.ts'), 'utf8'), /bridge\.uninstall/);
const electronMainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.js'), 'utf8');
assert.match(electronMainSource, /registerDeepLinks:\s*false/, 'installed shells must not claim the Cortex protocol handler');
assert.match(electronMainSource, /taskNotificationActivation\.activate/, 'source backlinks must navigate through the trusted workspace activation path');
const workspacePreloadSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
assert.match(workspacePreloadSource, /installed-apps:open-source-conversation/);
assert.match(workspacePreloadSource, /installed-apps:project/);
const inspectRouteSource = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'installed-apps', 'inspect', 'route.ts'), 'utf8');
assert.match(inspectRouteSource, /rememberMiniAppProjectAssociation/);
const { parseDeepLink, parseSourceDeepLink, partitionFor, sourceDeepLink } = require('../electron/installed-app-main.js');
const { safeAccelerator } = require('../electron/installed-app-privileges.js');
assert.equal(safeAccelerator('CommandOrControl+Shift+K'), 'CommandOrControl+Shift+K');
assert.throws(() => safeAccelerator('K'));
assert.throws(() => safeAccelerator('CommandOrControl+1'), /workspace tab switcher/);
assert.equal(parseDeepLink(`cortex://app/${updated.id}`, 'cortex'), updated.id);
assert.equal(parseDeepLink(`w3i://app/${updated.id}`, 'cortex'), null);
assert.equal(parseSourceDeepLink(sourceDeepLink(updated.id, 'cortex'), 'cortex'), updated.id);
assert.equal(partitionFor('cortex', updated.id), `persist:cortex-installed-app-${updated.id}`);
console.log('PASS level-3 CSP script isolation, level-gated preload, shortcut allowlist, product-specific deep link and partition');

fs.rmSync(root, { recursive: true, force: true });
console.log('verify:installed-apps OK');
