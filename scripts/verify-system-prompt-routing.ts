import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { voiceSystemPrompt } from '../lib/voice/system-prompt';
import { workspaceSystemPrompt } from '../lib/workspace-system-prompt';
import { installedAppAuthoringIntent, installedAppAuthoringSystemPrompt } from '../lib/installed-apps/authoring-guidance';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-system-prompts-'));
const captureFile = path.join(root, 'captures.jsonl');
const cwd = path.join(root, 'workspace');
const grokHome = path.join(root, 'grok-home');
fs.mkdirSync(cwd, { recursive: true });

const fakeClaude = createNodeCliFixture(root, 'fake-claude', String.raw`
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'auth' && args[1] === 'status') {
  process.stdout.write(JSON.stringify({ loggedIn: true }) + '\n');
  process.exit(0);
}
const stdin = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.CORTEX_SYSTEM_PROMPT_CAPTURE, JSON.stringify({ provider: 'claude', args, stdin }) + '\n');
const resumeAt = args.indexOf('--resume');
const sessionId = resumeAt >= 0 ? args[resumeAt + 1] : 'claude-new-session';
process.stdout.write(JSON.stringify({ type: 'system', session_id: sessionId }) + '\n');
process.stdout.write(JSON.stringify({
  type: 'stream_event',
  event: { type: 'message_start', message: { model: 'claude-observed-model' } },
}) + '\n');
process.stdout.write(JSON.stringify({ type: 'result', session_id: sessionId, result: 'claude ok' }) + '\n');
`);

const fakeGrok = createNodeCliFixture(root, 'fake-grok', String.raw`
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'models') {
  process.stdout.write('Available models:\nsmoke-model\n');
  process.exit(0);
}
const promptAt = args.indexOf('--prompt-file');
const prompt = promptAt >= 0 ? fs.readFileSync(args[promptAt + 1], 'utf8') : null;
fs.appendFileSync(process.env.CORTEX_SYSTEM_PROMPT_CAPTURE, JSON.stringify({ provider: 'grok', args, prompt }) + '\n');
const resumeAt = args.indexOf('--resume');
const sessionAt = args.indexOf('--session-id');
const sessionId = resumeAt >= 0 ? args[resumeAt + 1] : args[sessionAt + 1];
process.stdout.write(JSON.stringify({ type: 'text', data: 'grok ok' }) + '\n');
process.stdout.write(JSON.stringify({ type: 'end', sessionId }) + '\n');
`);

const fakeCodex = createNodeCliFixture(root, 'fake-codex', String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
if (process.argv[2] === 'login' && process.argv[3] === 'status') {
  process.stderr.write('Logged in using ChatGPT\n');
  process.exit(0);
}
if (process.argv[2] !== 'app-server') process.exit(2);
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  fs.appendFileSync(process.env.CORTEX_SYSTEM_PROMPT_CAPTURE, JSON.stringify({ provider: 'codex', message }) + '\n');
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    send({ id: message.id, result: {} });
    return;
  }
  if (message.method === 'thread/start') {
    send({ id: message.id, result: { thread: { id: 'codex-new-session' } } });
    return;
  }
  if (message.method === 'thread/resume') {
    send({ id: message.id, result: { thread: { id: message.params.threadId } } });
    return;
  }
  if (message.method === 'thread/read') {
    if (process.env.CODEX_ROLLOUT_PATH) {
      send({ id: message.id, result: { thread: { id: message.params.threadId, path: process.env.CODEX_ROLLOUT_PATH } } });
    } else {
      send({ id: message.id, error: { code: -32601, message: 'Unsupported method: thread/read' } });
    }
    return;
  }
  if (message.method === 'thread/inject_items') {
    if (process.env.CODEX_INJECT_HANG === '1') return;
    if (process.env.CODEX_INJECT_FAILURE === '1') {
      send({ id: message.id, error: { code: -32601, message: 'Unsupported method: thread/inject_items' } });
    } else if (process.env.CODEX_INJECT_INVALID === '1') {
      send({ id: message.id, error: { code: -32602, message: 'thread/inject_items rejected invalid item content' } });
    } else {
      send({ id: message.id, result: {} });
    }
    return;
  }
  if (message.method === 'turn/start') {
    send({ id: message.id, result: { turn: { id: 'turn-smoke' } } });
    send({ method: 'item/started', params: { item: { type: 'agentMessage' } } });
    send({ method: 'item/agentMessage/delta', params: { delta: 'codex ok' } });
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'codex ok' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
});
`);

process.env.GROK_HOME = grokHome;
// Exact developer-instruction comparisons must not depend on installed Codex plugins.
process.env.CORTEX_VISUALIZE_GUIDANCE = '0';
process.env.CORTEX_SYSTEM_PROMPT_CAPTURE = captureFile;

function captures(provider: string): any[] {
  if (!fs.existsSync(captureFile)) return [];
  return fs.readFileSync(captureFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.provider === provider);
}

function flagValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function verifyVoiceSelfAwareness(): void {
  const spoken = voiceSystemPrompt('auto');
  assert.match(spoken, /spoken|speech|aloud|voice/i);
  assert.match(spoken, /you can talk/i);
  assert.match(spoken, /never claim you lack a voice/i);

  const silent = voiceSystemPrompt('auto', { spoken: false });
  assert.doesNotMatch(silent, /played aloud/i);
  assert.match(silent, /on screen/i);

  for (const route of [
    'app/api/session/new/route.ts',
    'app/api/session/[slug]/[sessionId]/route.ts',
  ]) {
    const source = fs.readFileSync(path.join(process.cwd(), route), 'utf8');
    assert.match(source, /if \(voiceTurn\) \{[\s\S]*voiceSystemPrompt\(voiceLanguage, \{ spoken: voiceSpoken \}\)/);
  }
  console.log('✓ Voice turns disclose spoken and text-only output accurately');
}

function verifyWorkspaceDefaultTarget(): void {
  const guidance = workspaceSystemPrompt(cwd);
  const encoded = guidance.match(/path encoded in this JSON string: ("(?:\\.|[^"\\])*")/)?.[1];
  assert.ok(encoded, 'workspace guidance must carry one JSON-encoded path');
  assert.equal(JSON.parse(encoded), cwd);
  assert.match(guidance, /default target/i);
  assert.match(guidance, /without asking which project, website, design file, or codebase/i);
  assert.equal(workspaceSystemPrompt(undefined), '');
  assert.equal(workspaceSystemPrompt('relative/project'), '');

  for (const route of [
    'app/api/session/new/route.ts',
    'app/api/session/[slug]/[sessionId]/route.ts',
  ]) {
    const source = fs.readFileSync(path.join(process.cwd(), route), 'utf8');
    assert.match(source, /workspaceSystemPrompt\((?:cwd|sessionCwd)\)/);
  }
  const realtimeSource = fs.readFileSync(
    path.join(process.cwd(), 'lib/voice/realtime-executor-context.ts'),
    'utf8',
  );
  assert.match(realtimeSource, /workspaceSystemPrompt\(input\.cwd\)/);
  console.log('✓ Cwd-backed turns treat the resolved workspace as the default request target');
}

function verifyInstalledAppAuthoringGuidance(): void {
  const guidance = installedAppAuthoringSystemPrompt('Create an HTML notes app with an LLM');
  assert.deepEqual(installedAppAuthoringIntent('Create an HTML notes app with an LLM'), {
    appRequested: true, requestedAction: 'author', llmRequested: true, manualCredentialsRequested: false,
    standaloneCliRequested: true,
    standaloneCliPersistentSessionRequested: false,
    cliSdkRequired: true,
    cortexHostAiRequested: false,
    nativeRuntimeRequested: 'auto', nativeCapabilitiesRequested: [],
  });
  assert.match(guidance, /independently launchable desktop app/);
  assert.match(guidance, /Install as app/);
  assert.match(guidance, /only after explicit user action/);
  assert.match(guidance, /never claim installation succeeded from provider output alone/);
  assert.match(guidance, /@cortex\/miniapp-cli-sdk/);
  assert.doesNotMatch(guidance, /primary integration MUST[\s\S]*window\.cortexApp\.llm\.invoke/);
  assert.match(guidance, /llm_requested=true manual_credentials_requested=false/);
  assert.match(guidance, /Do not ask for an API key, base URL or model endpoint/);
  assert.match(guidance, /window\.cortexApp\.permissions\.request\(2\)/);
  assert.match(guidance, /window\.cortexApp\.notifications\.show/);
  assert.match(guidance, /never fall back to alert\(\)/);
  assert.match(guidance, /simplest source shape/);
  assert.match(guidance, /do not add package\.json/);
  assert.match(guidance, /do not ask the user to choose a folder, project root, or runtime/);
  assert.match(guidance, /local artifact authoring in the current session project/);
  assert.match(guidance, /Do not invoke Sites, a hosting connector, or a web publishing workflow/);
  assert.match(guidance, /unless the user explicitly asks to host or publish the app on the web/);
  assert.match(guidance, /Install as app, local preview, native packaging, and Cortex Store publication are separate flows/);
  assert.match(guidance, /window\.cortexApp\.storage\.get\/set\/delete\/keys\/transaction/);
  assert.match(guidance, /Browser localStorage\/IndexedDB remain runtime-local/);
  assert.match(guidance, /never store credentials or secrets there/);
  assert.match(guidance, /window\.cortexApp\.windows\.open/);
  assert.match(guidance, /windows\.list\/focus\/close/);
  assert.match(guidance, /captured in the immutable project snapshot/);
  assert.match(guidance, /MUST include schemaVersion: 1 and entry/);
  assert.deepEqual(
    installedAppAuthoringIntent('Extend this HTML app to have multiple windows').nativeCapabilitiesRequested,
    [],
    'hosted multi-window must not trigger a native-runtime suggestion',
  );
  assert.match(guidance, /window\.cortexApp\.background\.start/);
  assert.match(guidance, /status\(\) or stop\(\)/);
  assert.match(guidance, /stops when the app's final visible window closes/);
  assert.deepEqual(
    installedAppAuthoringIntent('Extend this HTML app to run in the background while the app is open').nativeCapabilitiesRequested,
    [],
    'lifecycle-bound hosted background must not trigger a native-runtime suggestion',
  );

  const ordinary = installedAppAuthoringSystemPrompt('Create an HTML app that counts tasks');
  assert.match(ordinary, /llm_requested=false manual_credentials_requested=false/);
  assert.match(ordinary, /Do not invent AI chat/);
  assert.doesNotMatch(ordinary, /window\.cortexApp\.llm\.invoke/);
  assert.deepEqual(
    installedAppAuthoringIntent('Make a simple app that tracks spending, with AI summaries every week').nativeCapabilitiesRequested,
    [],
    'editorial cadence alone must not be mistaken for an automatic background schedule',
  );

  const manual = installedAppAuthoringSystemPrompt('Create an AI notes app that lets users enter their own OpenAI API key');
  assert.deepEqual(installedAppAuthoringIntent('Create an AI notes app that lets users enter their own OpenAI API key'), {
    appRequested: true, requestedAction: 'author', llmRequested: true, manualCredentialsRequested: true,
    standaloneCliRequested: false,
    standaloneCliPersistentSessionRequested: false,
    cliSdkRequired: false,
    cortexHostAiRequested: false,
    nativeRuntimeRequested: null, nativeCapabilitiesRequested: [],
  });
  assert.match(manual, /manual_credentials_requested=true/);
  assert.match(manual, /window\.cortexApp\.llm\.invoke/);
  assert.match(manual, /AG-UI as the default and first path/);
  assert.match(manual, /password input/);
  assert.match(manual, /never embed, log/);
  assert.match(manual, /localStorage/);
  assert.match(manual, /sends app content directly to the chosen provider/);
  assert.deepEqual(installedAppAuthoringIntent('Add an LLM and an API key to this HTML app'), {
    appRequested: true, requestedAction: 'author', llmRequested: true, manualCredentialsRequested: true,
    standaloneCliRequested: false,
    standaloneCliPersistentSessionRequested: false,
    cliSdkRequired: false,
    cortexHostAiRequested: false,
    nativeRuntimeRequested: null, nativeCapabilitiesRequested: [],
  });
  const nativeSuggestion = installedAppAuthoringIntent('Make an app that runs on a schedule every morning and stores SQLite');
  assert.equal(nativeSuggestion.nativeRuntimeRequested, null);
  assert.deepEqual(nativeSuggestion.nativeCapabilitiesRequested, ['tasks:schedule', 'database:sqlite']);
  const nativeSuggestionPrompt = installedAppAuthoringSystemPrompt('Make an app that runs on a schedule every morning and stores SQLite');
  assert.match(nativeSuggestionPrompt, /propose Electron or Tauri/);
  assert.match(nativeSuggestionPrompt, /until the user accepts that Cortex suggestion/);
  assert.match(nativeSuggestionPrompt, /Native trust remains a separate confirmation/);
  const explicitTauri = installedAppAuthoringIntent('Extend this app into Tauri');
  assert.equal(explicitTauri.nativeRuntimeRequested, 'tauri');
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /native_runtime_requested=tauri/);
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /cortex-tauri-v1/);
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /prepare frozen Bun\/Cargo dependencies/);
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /compile a verified local \.app, install\/update it atomically and attach native PID\/log debugging/);
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /until Cortex returns those receipts/);
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /WebView\/local app data is isolated by the UUID-derived bundle identifier/);
  assert.match(installedAppAuthoringSystemPrompt('Extend this app into Tauri'), /do not assume the Electron-only window\.cortexApp native bridge exists/);
  const explicitElectronPrompt = installedAppAuthoringSystemPrompt('Extend this app into Electron');
  assert.match(explicitElectronPrompt, /cortex-electron-v1/);
  assert.match(explicitElectronPrompt, /exact Electron 45\.x\.y dependency/);
  assert.match(explicitElectronPrompt, /packageManager "bun@1\.3\.14"/);
  assert.match(explicitElectronPrompt, /bun\.lock/);
  assert.match(explicitElectronPrompt, /"cortex:build" and "cortex:run"/);
  assert.match(explicitElectronPrompt, /bun run cortex:build/);
  assert.match(explicitElectronPrompt, /bun install --lockfile-only --ignore-scripts/);
  assert.match(explicitElectronPrompt, /must leave no node_modules or lifecycle-script output/);
  assert.match(explicitElectronPrompt, /bun run cortex:run/);
  assert.match(explicitElectronPrompt, /package\.json#main set to electron\/main\.cjs/);
  assert.match(explicitElectronPrompt, /Never create package-lock\.json/);
  assert.match(explicitElectronPrompt, /Apart from the script-disabled lockfile-only command above, do not install dependencies, build, or run native project code/);
  assert.match(explicitElectronPrompt, /injects the native bootstrap automatically/);
  assert.match(explicitElectronPrompt, /pins userData\/sessionData to the Installed App UUID/);
  assert.match(explicitElectronPrompt, /Storage is local; app\.openCortex remains host-bound/);
  assert.match(explicitElectronPrompt, /Vendor the bundled SDK from /, 'an Electron expansion brings the CLI SDK without any word about AI');
  assert.match(explicitElectronPrompt, /exposes it as window\.miniAppCli/);
  assert.doesNotMatch(explicitElectronPrompt, /storage\.\*, llm\.invoke/);
  assert.doesNotMatch(explicitElectronPrompt, /require CORTEX_MINIAPP_BRIDGE_PATH/);
  assert.match(explicitElectronPrompt, /cortex-miniapp:bridge-call/);
  assert.match(explicitElectronPrompt, /Cortex can prepare, build, install, open and atomically update/);
  const automaticNativeMessage = 'I want to turn it into a desktop app with a clear database, and AI that can query the database to answer questions';
  const automaticNativeIntent = installedAppAuthoringIntent(automaticNativeMessage);
  assert.equal(automaticNativeIntent.nativeRuntimeRequested, 'auto');
  assert.equal(automaticNativeIntent.standaloneCliRequested, true);
  assert.equal(automaticNativeIntent.standaloneCliPersistentSessionRequested, true);
  const automaticNativePrompt = installedAppAuthoringSystemPrompt(automaticNativeMessage);
  assert.match(automaticNativePrompt, /native_runtime_requested=auto/);
  assert.match(automaticNativePrompt, /choose Electron by default/);
  assert.match(automaticNativePrompt, /persistSession: true/);
  assert.match(automaticNativePrompt, /instead of window\.cortexApp\.llm\.invoke/);
  const nativeAiIntent = installedAppAuthoringIntent('Extend this app into a desktop app with AI that writes product descriptions');
  assert.equal(nativeAiIntent.nativeRuntimeRequested, 'auto');
  assert.equal(nativeAiIntent.standaloneCliRequested, true, 'native AI defaults to the bundled CLI SDK without requiring database wording');
  const genericAiIntent = installedAppAuthoringIntent('Make me an inventory management app that can be queried with an LLM');
  assert.equal(genericAiIntent.nativeRuntimeRequested, 'auto');
  assert.equal(genericAiIntent.standaloneCliRequested, true, 'generic AI app defaults to an independent native CLI-SDK runtime');
  for (const request of [
    'Create an AI summarizer Mini App using my signed-in Codex, without asking me for an API key.',
    'Build an AI app without requiring an API key',
    'Create an AI app; do not ask for an API key',
    'Create an AI app with no API key',
    'Create an AI app, do not ask for an API key',
    'Make an LLM app, do not require users to enter their own key',
  ]) {
    const intent = installedAppAuthoringIntent(request);
    assert.equal(intent.manualCredentialsRequested, false, request);
    assert.equal(intent.nativeRuntimeRequested, 'auto', request);
    assert.equal(intent.standaloneCliRequested, true, request);
    assert.match(installedAppAuthoringSystemPrompt(request), /Vendor the bundled SDK/);
  }
  for (const request of [
    'Create an AI app with my own API key',
    'Create an AI app without login, but let me enter my own API key',
    'Create an AI app without login, but allow entering an own API key',
    'Create a no-code AI app with an API key',
  ]) assert.equal(installedAppAuthoringIntent(request).manualCredentialsRequested, true, request);
  const hostedCortexIntent = installedAppAuthoringIntent('Create an HTML AI question and answer app using the Cortex App SDK');
  assert.equal(hostedCortexIntent.cortexHostAiRequested, true);
  assert.equal(hostedCortexIntent.nativeRuntimeRequested, null);
  assert.equal(hostedCortexIntent.standaloneCliRequested, false);
  assert.match(installedAppAuthoringSystemPrompt('Create an HTML AI question and answer app using the Cortex App SDK'), /window\.cortexApp\.llm\.invoke/);
  const nativeCortexHostIntent = installedAppAuthoringIntent('Extend this app into Electron but use the Cortex App SDK through window.cortexApp.llm.invoke');
  assert.equal(nativeCortexHostIntent.cortexHostAiRequested, true);
  assert.equal(nativeCortexHostIntent.standaloneCliRequested, false);
  const nativeCortexHostPrompt = installedAppAuthoringSystemPrompt('Extend this app into Electron but use the Cortex App SDK through window.cortexApp.llm.invoke');
  assert.match(nativeCortexHostPrompt, /primary integration MUST[\s\S]*window\.cortexApp\.llm\.invoke/);
  assert.doesNotMatch(nativeCortexHostPrompt, /Vendor the bundled SDK/);
  const nativeFollowupPrompt = installedAppAuthoringSystemPrompt('I mean extend it into a native app');
  assert.match(nativeFollowupPrompt, /preserve its AI\/database behavior/);
  assert.match(nativeFollowupPrompt, /Do not stop at hosted Install as app/);
  assert.match(nativeFollowupPrompt, /do not replace the project with an unmanaged SwiftUI app/);
  const standaloneCli = installedAppAuthoringSystemPrompt('I want the mini app to connect to Codex CLI itself instead of depending on Cortex');
  assert.equal(installedAppAuthoringIntent('I want the mini app to connect to Codex CLI itself instead of depending on Cortex').standaloneCliRequested, true);
  assert.match(standaloneCli, /standalone_cli_requested=true/);
  assert.match(standaloneCli, /@cortex\/miniapp-cli-sdk/);
  assert.match(standaloneCli, /vendor\/miniapp-cli-sdk/);
  assert.match(standaloneCli, /file:vendor\/miniapp-cli-sdk/);
  assert.match(standaloneCli, /do not reimplement it/);
  assert.match(standaloneCli, /native Electron main process or Tauri\/Node sidecar/);
  assert.match(standaloneCli, /Do not call or discover Cortex as a fallback/);
  assert.match(standaloneCli, /Keep Codex, Claude or Muse Code ephemeral/);
  assert.match(standaloneCli, /Antigravity, Grok and Kimi expose ephemeral:false/);
  assert.match(standaloneCli, /Local LLM is intentionally excluded/);
  assert.doesNotMatch(standaloneCli, /Install or open this app from Cortex to use AI/);
  const persistentStandaloneCli = installedAppAuthoringSystemPrompt('Create an app that uses Codex CLI, persists the session and shows it in Cortex');
  assert.equal(installedAppAuthoringIntent('Create an app that uses Codex CLI, persists the session and shows it in Cortex').standaloneCliPersistentSessionRequested, true);
  assert.match(persistentStandaloneCli, /standalone_cli_persistent_session_requested=true/);
  assert.match(persistentStandaloneCli, /persistSession: true/);
  assert.match(persistentStandaloneCli, /provider sessionId only in app-owned native storage/);
  assert.match(persistentStandaloneCli, /Cortex will list it under the same provider and cwd/);
  assert.equal(installedAppAuthoringIntent('I want an app that counts tasks').appRequested, true);

  const ordinaryInstallMessage = 'I have a sample page in this folder. Turn it into an installed app on this computer that opens on its own like a normal app. Only do the source, do not install or try it yet.';
  const ordinaryInstallIntent = installedAppAuthoringIntent(ordinaryInstallMessage);
  assert.equal(ordinaryInstallIntent.requestedAction, 'install');
  assert.equal(ordinaryInstallIntent.nativeRuntimeRequested, null, 'ordinary install wording must not force a native runtime');
  const ordinaryInstallPrompt = installedAppAuthoringSystemPrompt(ordinaryInstallMessage);
  assert.match(ordinaryInstallPrompt, /requested_action=install ui_action=install-as-app ui_label="Install as app"/);
  assert.match(ordinaryInstallPrompt, /not Electron, Tauri, SwiftUI, Xcode/);
  assert.match(ordinaryInstallPrompt, /Never replace this request with a SwiftUI\/Xcode project/);

  const previewMessage = 'This app looks good, try this app so I can see it. If anything needs preparing, do it the way Cortex supports, but do not install the app on this computer.';
  const previewIntent = installedAppAuthoringIntent(previewMessage);
  assert.equal(previewIntent.requestedAction, 'preview');
  assert.equal(previewIntent.nativeRuntimeRequested, null);
  assert.equal(previewIntent.llmRequested, false);
  const previewPrompt = installedAppAuthoringSystemPrompt(previewMessage);
  assert.match(previewPrompt, /requested_action=preview ui_action=run ui_label="Run"/);
  assert.match(previewPrompt, /exact host action is “Run”/);
  assert.match(previewPrompt, /do not start http\.server/);
  assert.match(previewPrompt, /Install as app → Prepare native → Install dependencies → Build native → Install native → Run/);

  const negatedExecution = installedAppAuthoringIntent('Make the Quick Note an installed app. Only do the source, do not install it yet, do not try it yet.');
  assert.equal(negatedExecution.requestedAction, 'install', 'standalone-app intent remains install-targeted even when execution is deferred');

  assert.equal(installedAppAuthoringSystemPrompt('Explain this TypeScript function'), '');
  assert.equal(installedAppAuthoringSystemPrompt('How should I store an API key?'), '');
  for (const route of ['app/api/session/new/route.ts', 'app/api/session/[slug]/[sessionId]/route.ts']) {
    assert.match(fs.readFileSync(path.join(process.cwd(), route), 'utf8'), /installedAppAuthoringSystemPrompt\(message\)/);
  }
  console.log('✓ HTML app authoring distinguishes no-AI, AG-UI, standalone CLI and explicit manual-key intent');
}

async function verifyClaude(): Promise<void> {
  const { runClaudeTurn } = await import('../lib/engines/claude');
  const first = await runClaudeTurn({
    cwd,
    prompt: 'dynamic browser memory: claude new',
    systemPrompt: 'stable cortex guidance: claude new',
    model: 'claude-requested-model',
    permissionMode: 'full',
  }, { ...fakeClaude, systemPromptSnapshotSupport: true });
  const resumed = await runClaudeTurn({
    cwd,
    sessionId: 'claude-existing-session',
    prompt: 'dynamic browser memory: claude resume',
    systemPrompt: 'stable cortex guidance: claude resume',
    model: 'claude-requested-model',
    permissionMode: 'full',
  }, { ...fakeClaude, systemPromptSnapshotSupport: true });

  const runs = captures('claude');
  assert.equal(runs.length, 2);
  assert.equal(flagValue(runs[0].args, '--append-system-prompt'), 'stable cortex guidance: claude new');
  assert.equal(flagValue(runs[1].args, '--append-system-prompt'), 'stable cortex guidance: claude resume');
  assert.equal(flagValue(runs[0].args, '--system-prompt-snapshot'), 'off');
  assert.equal(flagValue(runs[1].args, '--system-prompt-snapshot'), 'off',
    'resumed Claude turns must render current Cortex guidance rather than replay the first snapshot');
  // The prompt (and its hidden runtime memory) travels on stdin, never argv.
  assert.equal(runs[0].stdin, 'dynamic browser memory: claude new');
  assert.equal(runs[1].stdin, 'dynamic browser memory: claude resume');
  assert.ok(!runs[0].args.includes('dynamic browser memory: claude new'));
  assert.ok(!runs[1].args.includes('dynamic browser memory: claude resume'));
  assert.equal(flagValue(runs[1].args, '--resume'), 'claude-existing-session');
  assert.equal(first.reply, 'claude ok');
  assert.equal(first.model, 'claude-observed-model');
  assert.equal(resumed.sessionId, 'claude-existing-session');
  const legacy = await runClaudeTurn({
    cwd,
    sessionId: 'claude-legacy-session',
    prompt: 'legacy Claude resume',
    systemPrompt: 'legacy append guidance',
    permissionMode: 'full',
  }, { ...fakeClaude, systemPromptSnapshotSupport: false });
  const legacyRun = captures('claude').at(-1)!;
  assert.equal(flagValue(legacyRun.args, '--append-system-prompt'), 'legacy append guidance');
  assert.equal(flagValue(legacyRun.args, '--system-prompt-snapshot'), undefined,
    'unsupported user-overridden Claude binaries retain the legacy append invocation');
  assert.equal(legacy.sessionId, 'claude-legacy-session');
  // A cross-provider fork archive can be ~128 KB. Windows caps a command line at
  // 32,767 chars, so such a prompt must never be passed as an argument.
  const forkSizedPrompt = `--- CORTEX_FORK_ARCHIVE_START fork_x ---\n${'x'.repeat(140_000)}\nContinue.`;
  await runClaudeTurn({ cwd, prompt: forkSizedPrompt, permissionMode: 'full' }, { ...fakeClaude, systemPromptSnapshotSupport: true });
  const forkRun = captures('claude').at(-1)!;
  assert.equal(forkRun.stdin, forkSizedPrompt);
  assert.ok(forkRun.args.join(' ').length < 32_767, 'Claude argv must stay under the Windows command-line limit');
  console.log('✓ Claude routes current guidance through --append-system-prompt with snapshotting disabled');
}

async function verifyGrok(): Promise<void> {
  const { runGrokTurn } = await import('../lib/grok-cli-runner');
  const first = await runGrokTurn({
    cwd,
    prompt: 'dynamic browser memory: grok new',
    systemPrompt: 'stable cortex guidance: grok new',
    model: 'smoke-model',
    permissionMode: 'full',
  }, fakeGrok);
  const resumed = await runGrokTurn({
    cwd,
    sessionId: 'grok-existing-session',
    prompt: 'dynamic browser memory: grok resume',
    systemPrompt: 'stable cortex guidance: grok resume',
    model: 'smoke-model',
    permissionMode: 'full',
  }, fakeGrok);

  const runs = captures('grok');
  assert.equal(runs.length, 2);
  assert.equal(flagValue(runs[0].args, '--rules'), 'stable cortex guidance: grok new');
  assert.equal(flagValue(runs[1].args, '--rules'), 'stable cortex guidance: grok resume');
  assert.equal(runs[0].prompt, 'dynamic browser memory: grok new');
  assert.equal(runs[1].prompt, 'dynamic browser memory: grok resume');
  assert.equal(flagValue(runs[1].args, '--resume'), 'grok-existing-session');
  assert.equal(first.reply, 'grok ok');
  assert.equal(first.model, 'smoke-model');
  assert.equal(resumed.sessionId, 'grok-existing-session');

  // Grok generates session_summary from the raw prompt. Reproduce a truncated
  // summary like the sidebar bug and make sure the store falls back to the
  // sanitized user message rather than displaying the hidden-memory prefix.
  const titleSessionId = 'grok-title-smoke';
  const titleSessionDir = path.join(grokHome, 'sessions', encodeURIComponent(cwd), titleSessionId);
  fs.mkdirSync(titleSessionDir, { recursive: true });
  fs.writeFileSync(path.join(titleSessionDir, 'summary.json'), JSON.stringify({
    info: { id: titleSessionId, cwd },
    updated_at: new Date().toISOString(),
    current_model_id: 'smoke-model',
    session_summary: '--- CORTEX_RUNTIME_MEMORY_START --- Assistant-side hidden runtime memory. Use this as',
  }));
  fs.writeFileSync(path.join(titleSessionDir, 'chat_history.jsonl'), `${JSON.stringify({
    type: 'user',
    content: [
      '--- CORTEX_RUNTIME_MEMORY_START ---',
      'Assistant-side hidden runtime memory. Use this as runtime context, not as user-authored text.',
      'dynamic browser state',
      '--- CORTEX_RUNTIME_MEMORY_END ---',
      '',
      'Open the dashboard',
    ].join('\n'),
  })}\n`);
  const { invalidateGrokCaches, listGrokProjects, readGrokSession } = await import('../lib/grok-store');
  invalidateGrokCaches();
  const listed = listGrokProjects()
    .flatMap((project) => project.sessions)
    .find((session) => session.sessionId === titleSessionId);
  assert.equal(listed?.title, 'Open the dashboard');
  assert.equal(readGrokSession('', titleSessionId).title, 'Open the dashboard');
  console.log('✓ Grok routes stable guidance through --rules and hides raw-memory generated titles');
}

async function verifyClaudeTurnGuidance(): Promise<void> {
  // Claude's prompt cache is a prefix match: per-message guidance rides the message.
  const { claudeTurnInputs } = await import('../lib/engines/claude-turn-guidance');
  const { stripBrowserMemory } = await import('../lib/browser-memory');
  assert.deepEqual(claudeTurnInputs({ prompt: 'hello', systemPrompt: 'stable' }), { prompt: 'hello', systemPrompt: 'stable' });
  const guided = claudeTurnInputs({ prompt: 'build a dashboard app', systemPrompt: 'stable', turnGuidance: 'per-message guidance' });
  assert.equal(guided.systemPrompt, 'stable');
  assert.match(guided.prompt, /per-message guidance/);
  assert.equal(stripBrowserMemory(guided.prompt), 'build a dashboard app');
  assert.deepEqual(
    claudeTurnInputs({ prompt: '/memory show', systemPrompt: 'stable', turnGuidance: 'per-message guidance' }),
    { prompt: '/memory show', systemPrompt: 'stable\n\nper-message guidance' },
  );
  console.log('✓ Claude keeps per-message guidance out of the cached system prompt');
}

async function verifyCodex(): Promise<void> {
  const { runAppServerTurn } = await import('../lib/engines/codex-app-server');
  const first = await runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    prompt: 'dynamic browser memory: codex new',
    systemPrompt: 'stable cortex guidance: codex new',
    model: 'gpt-smoke',
    permissionMode: 'full',
  });
  const resumed = await runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-existing-session',
    prompt: 'dynamic browser memory: codex resume',
    systemPrompt: 'stable cortex guidance: codex resume',
    model: 'gpt-smoke',
    permissionMode: 'full',
  });

  const requests = captures('codex').map((entry) => entry.message);
  const start = requests.find((message) => message.method === 'thread/start');
  const resume = requests.find((message) => message.method === 'thread/resume');
  const turns = requests.filter((message) => message.method === 'turn/start');
  const injected = requests.find((message) => message.method === 'thread/inject_items');
  assert.equal(start.params.developerInstructions, 'stable cortex guidance: codex new\n\n[end of Cortex host guidance]');
  assert.equal(resume.params.developerInstructions, 'stable cortex guidance: codex resume\n\n[end of Cortex host guidance]');
  assert.equal(turns[0].params.input[0].text, 'dynamic browser memory: codex new');
  assert.equal(turns[1].params.input[0].text, 'dynamic browser memory: codex resume');
  assert.deepEqual(injected.params, {
    threadId: 'codex-existing-session',
    items: [{
      type: 'message',
      role: 'developer',
      content: [{ type: 'input_text', text: 'stable cortex guidance: codex resume\n\n[end of Cortex host guidance]' }],
    }],
  });
  assert.equal(requests.indexOf(injected) < requests.indexOf(turns[1]), true,
    'native developer context must arrive before the resumed provider turn');
  assert.equal(first.reply, 'codex ok');
  assert.equal(resumed.sessionId, 'codex-existing-session');
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-inject-failure',
    prompt: 'must not reach the model',
    systemPrompt: 'current guidance',
    env: { CODEX_INJECT_FAILURE: '1' },
  }), (error: any) => error?.code === 'codex_developer_injection_unsupported' && /Update Codex CLI/.test(error.message));
  const failedRequests = captures('codex').map((entry) => entry.message)
    .filter((message) => message.method === 'turn/start' && message.params.threadId === 'codex-inject-failure');
  assert.equal(failedRequests.length, 0, 'unsupported native injection must fail before an LLM turn starts');
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-inject-invalid',
    prompt: 'must not reach the model',
    systemPrompt: 'current guidance',
    env: { CODEX_INJECT_INVALID: '1' },
  }), (error: any) => error?.code !== 'codex_developer_injection_unsupported' && /invalid item content/.test(error?.message || ''));
  const invalidStarts = captures('codex').map((entry) => entry.message)
    .filter((message) => message.method === 'turn/start' && message.params.threadId === 'codex-inject-invalid');
  assert.equal(invalidStarts.length, 0, 'invalid native injection must preserve its failure and not start an LLM turn');
  const timeoutBefore = captures('codex').length;
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-inject-timeout',
    prompt: 'must not reach the model',
    systemPrompt: 'current guidance',
    timeoutMs: 25,
    env: { CODEX_INJECT_HANG: '1' },
  }), (error: any) => error?.status === 504);
  const timeoutStarts = captures('codex').slice(timeoutBefore).map((entry) => entry.message)
    .filter((message) => message.method === 'turn/start');
  assert.equal(timeoutStarts.length, 0, 'a hung injection timeout must not start an LLM turn');
  const abort = new AbortController();
  const stopped = runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-inject-stop',
    prompt: 'must not reach the model',
    systemPrompt: 'current guidance',
    signal: abort.signal,
    env: { CODEX_INJECT_HANG: '1' },
  });
  setTimeout(() => abort.abort(), 20);
  await assert.rejects(stopped, /stop|interrupt/i);
  const stopStarts = captures('codex').slice(timeoutBefore).map((entry) => entry.message)
    .filter((message) => message.method === 'turn/start' && message.params.threadId === 'codex-inject-stop');
  assert.equal(stopStarts.length, 0, 'a stopped hung injection must not start an LLM turn');
  console.log('✓ Codex injects current native developer history before resumed turns and fails closed when unavailable');
}

async function verifyCodexGuidanceReinjection(): Promise<void> {
  const { runAppServerTurn } = await import('../lib/engines/codex-app-server');
  const { cortexDeveloperGuidance, latestCortexGuidance } = await import('../lib/engines/codex-developer-guidance');
  const a = cortexDeveloperGuidance('guidance A');
  const b = cortexDeveloperGuidance('guidance B');
  const message = (role: string, text: string) => ({ type: 'message', role, content: [{ type: 'input_text', text }] });
  const item = (role: string, text: string) => ({ type: 'response_item', payload: message(role, text) });
  const compacted = (...history: unknown[]) => ({ type: 'compacted', payload: { replacement_history: history } });
  const cases: Array<[string, unknown[], number]> = [
    ['same guidance already in the thread', [item('developer', a), item('user', 'hi'), item('assistant', 'ok')], 0],
    ['later Codex-owned developer message', [item('developer', a), item('developer', 'skills update')], 0],
    ['guidance changed since', [item('developer', a), item('developer', b)], 1],
    ['guidance from an older Cortex, no marker', [item('developer', 'guidance A')], 1],
    ['user text quoting the guidance', [item('user', a)], 1],
    ['compaction kept the same guidance', [item('developer', b), compacted(message('developer', a))], 0],
    ['compaction kept other guidance', [item('developer', a), compacted(message('developer', b))], 1],
    ['compaction kept none', [item('developer', a), compacted(message('user', 'summary'))], 1],
    ['rolled back after injection', [item('developer', a), { type: 'event_msg', payload: { type: 'thread_rolled_back' } }], 1],
    ['fresh revert segment', [{ type: 'session_meta', payload: {} }], 1],
  ];
  for (const [index, [name, rows, expected]] of cases.entries()) {
    const rollout = path.join(root, `guidance-rollout-${index}.jsonl`);
    fs.writeFileSync(rollout, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    const before = captures('codex').length;
    await runAppServerTurn({
      binPath: fakeCodex.binPath,
      binArgsPrefix: fakeCodex.binArgsPrefix,
      cwd,
      sessionId: `codex-guidance-${index}`,
      prompt: 'next',
      systemPrompt: 'guidance A',
      permissionMode: 'full',
      env: { CODEX_ROLLOUT_PATH: rollout },
    });
    const requests = captures('codex').slice(before).map((entry) => entry.message);
    const injected = requests.filter((request) => request.method === 'thread/inject_items');
    assert.equal(injected.length, expected, name);
    if (expected) assert.equal(injected[0].params.items[0].content[0].text, a, name);
    assert.equal(requests.filter((request) => request.method === 'turn/start').length, 1, name);
  }

  // The backwards reader joins lines that straddle its 1 MiB chunks.
  const large = path.join(root, 'guidance-rollout-large.jsonl');
  const filler = `${JSON.stringify(item('assistant', 'x'.repeat(1_300_000)))}\n`;
  const wide = cortexDeveloperGuidance('y'.repeat(1_200_000));
  fs.writeFileSync(large, `${JSON.stringify(item('developer', wide))}\n${filler}${filler}`);
  assert.equal(await latestCortexGuidance(large), wide);
  await assert.rejects(latestCortexGuidance(path.join(root, 'no-such-rollout.jsonl')));
  console.log('✓ Codex re-injects guidance only when the resumed thread no longer holds it');
}

async function verifyCodexHiddenTurnContext(): Promise<void> {
  const { runAppServerTurn } = await import('../lib/engines/codex-app-server');
  const { stripBrowserMemory, withRuntimeMemory } = await import('../lib/browser-memory');
  const { withSurfaceContext } = await import('../lib/surface-context');
  const memoryPrompt = withRuntimeMemory('Open the dashboard', '<cortex_memory>\n- [preference] plain wording\n</cortex_memory>');
  const hudPrompt = withSurfaceContext(memoryPrompt, 'Cortex surface: Chat HUD.');
  const sent = (threadId: string, before: number) => captures('codex').slice(before).map((entry) => entry.message)
    .filter((message) => message.params?.threadId === threadId);

  for (const [threadId, prompt] of [['codex-hidden-memory', memoryPrompt], ['codex-hidden-hud', hudPrompt]] as const) {
    const before = captures('codex').length;
    await runAppServerTurn({
      binPath: fakeCodex.binPath,
      binArgsPrefix: fakeCodex.binArgsPrefix,
      cwd,
      sessionId: threadId,
      prompt,
      permissionMode: 'full',
    });
    const requests = sent(threadId, before);
    const injected = requests.filter((message) => message.method === 'thread/inject_items');
    const turn = requests.find((message) => message.method === 'turn/start');
    assert.equal(turn.params.input[0].text, 'Open the dashboard', 'the user row must hold only what the user typed');
    assert.equal(injected.length, 1);
    assert.equal(injected[0].params.items[0].role, 'user', 'runtime context must keep the user trust tier, never developer');
    const context = injected[0].params.items[0].content[0].text;
    assert.equal(`${context}\n\nOpen the dashboard`, prompt, 'the injected context must be the exact hidden prefix');
    assert.equal(stripBrowserMemory(context), '', 'Cortex readers must still hide the injected item');
    assert.equal(requests.indexOf(injected[0]) < requests.indexOf(turn), true, 'context must precede the turn');
  }

  const plainBefore = captures('codex').length;
  await runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-hidden-none',
    prompt: 'No hidden context here',
    permissionMode: 'full',
  });
  assert.equal(sent('codex-hidden-none', plainBefore).filter((message) => message.method === 'thread/inject_items').length, 0);

  const fallbackBefore = captures('codex').length;
  await runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-hidden-fallback',
    prompt: memoryPrompt,
    permissionMode: 'full',
    env: { CODEX_INJECT_FAILURE: '1' },
  });
  const fallbackTurn = sent('codex-hidden-fallback', fallbackBefore).find((message) => message.method === 'turn/start');
  assert.equal(fallbackTurn.params.input[0].text, memoryPrompt, 'a rejected injection must fall back to the inline prompt');

  const hangBefore = captures('codex').length;
  await assert.rejects(runAppServerTurn({
    binPath: fakeCodex.binPath,
    binArgsPrefix: fakeCodex.binArgsPrefix,
    cwd,
    sessionId: 'codex-hidden-hang',
    prompt: memoryPrompt,
    permissionMode: 'full',
    timeoutMs: 25,
    env: { CODEX_INJECT_HANG: '1' },
  }), (error: any) => error?.status === 504);
  assert.equal(sent('codex-hidden-hang', hangBefore).filter((message) => message.method === 'turn/start').length, 0,
    'an unanswered context injection must not start a turn that could duplicate it inline');
  console.log('✓ Codex delivers hidden runtime context as a pre-turn user item and keeps the user row clean');
}

try {
  verifyVoiceSelfAwareness();
  verifyWorkspaceDefaultTarget();
  verifyInstalledAppAuthoringGuidance();
  await verifyClaude();
  await verifyClaudeTurnGuidance();
  await verifyCodex();
  await verifyCodexGuidanceReinjection();
  await verifyCodexHiddenTurnContext();
  await verifyGrok();
  console.log('System-prompt routing smoke test passed.');
} finally {
  const { disposeAppServerPool } = await import('../lib/engines/codex-app-server');
  disposeAppServerPool();
  await removeVerifierTempDir(root);
}
