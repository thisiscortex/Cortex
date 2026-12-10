import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectMiniAppProject,
  publicMiniAppProjectSummary,
  type DetectedMiniAppProject,
} from '../lib/installed-apps/project-detector';
import { parseMiniAppManifest } from '../lib/installed-apps/miniapp-manifest';
import {
  decideMiniAppRuntime,
  shouldSuppressRuntimeSuggestion,
} from '../lib/installed-apps/runtime-decision';
import { latestSessionMiniAppHtml, miniAppSessionTranscriptRevision, sessionMiniAppHtmlCandidates } from '../lib/installed-apps/session-artifact';
import { miniAppSessionActionPolicy } from '../lib/installed-apps/session-action-policy';
import {
  MINIAPP_REQUESTED_ACTION_CONTRACT,
  miniAppNativeSetupAction,
  miniAppNativeSetupLabelKey,
  miniAppProjectBarKind,
} from '../lib/installed-apps/native-setup-action';
import { inspectMiniAppSessionCandidates } from '../components/installed-apps/inspectSessionCandidates';
import { readMiniAppProjectAssociations, rememberMiniAppProjectAssociation } from '../lib/installed-apps/project-associations';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-foundation-'));

function directory(...segments: string[]): string {
  const result = path.join(root, ...segments);
  fs.mkdirSync(result, { recursive: true });
  return result;
}

function write(file: string, contents: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

function html(directoryPath: string, name = 'index.html'): string {
  return write(path.join(directoryPath, name), '<!doctype html><title>Fixture</title><h1>Fixture</h1>');
}

function sourceHash(char: string): string {
  return char.repeat(64);
}

try {
  const simpleRoot = directory('simple');
  const simpleHtml = html(simpleRoot);
  const simple = detectMiniAppProject({ htmlPath: simpleHtml, sessionCwd: simpleRoot });
  assert.equal(simple.kind, 'simple-html');
  assert.equal(simple.suggestedRuntime, 'hosted-web');
  assert.equal(simple.projectRoot, fs.realpathSync(simpleRoot));
  assert.equal(simple.manifest, undefined);
  assert.equal(simple.inSessionProject, true);
  assert(!JSON.stringify(publicMiniAppProjectSummary(simple)).includes(fs.realpathSync(simpleRoot)), 'public project summary must not expose an absolute path');
  console.log('PASS simple HTML stays manifest-free and hosted');

  const webRoot = directory('web-project');
  write(path.join(webRoot, 'package.json'), JSON.stringify({ name: 'web-project', scripts: { build: 'vite build' } }));
  write(path.join(webRoot, 'bun.lock'), 'lockfileVersion = 1\n');
  const web = detectMiniAppProject({ htmlPath: html(path.join(webRoot, 'dist')), sessionCwd: webRoot });
  assert.equal(web.kind, 'web-project');
  assert.equal(web.projectRoot, fs.realpathSync(webRoot));
  assert.equal(web.suggestedRuntime, 'hosted-web');
  assert(web.evidence.some((item) => item.kind === 'lockfile'));
  console.log('PASS nearest web package is detected without native escalation');

  const workspaceRoot = directory('workspace');
  write(path.join(workspaceRoot, 'package.json'), JSON.stringify({ private: true, workspaces: ['apps/*'] }));
  const workspaceApp = directory('workspace', 'apps', 'expense');
  write(path.join(workspaceApp, 'package.json'), JSON.stringify({ name: 'expense' }));
  const workspaceProject = detectMiniAppProject({ htmlPath: html(path.join(workspaceApp, 'public')), sessionCwd: workspaceRoot });
  assert.equal(workspaceProject.projectRoot, fs.realpathSync(workspaceApp));
  assert.equal(workspaceProject.workspaceRoot, fs.realpathSync(workspaceRoot));
  assert.equal(workspaceProject.kind, 'web-project');
  console.log('PASS monorepo keeps nearest app root and separate workspace root');

  const electronRoot = directory('electron-project');
  write(path.join(electronRoot, 'package.json'), JSON.stringify({
    name: 'electron-project',
    main: 'electron/main.js',
    devDependencies: { electron: '45.0.0' },
  }));
  write(path.join(electronRoot, 'electron', 'main.js'), 'module.exports = {};\n');
  const electron = detectMiniAppProject({ htmlPath: html(path.join(electronRoot, 'renderer')), sessionCwd: electronRoot });
  assert.equal(electron.kind, 'electron');
  assert.equal(electron.confidence, 'exact');
  assert.equal(electron.suggestedRuntime, 'electron');
  console.log('PASS exact Electron markers select the existing native runtime');

  const tauriRoot = directory('tauri-project');
  write(path.join(tauriRoot, 'src-tauri', 'tauri.conf.json'), '{}');
  write(path.join(tauriRoot, 'src-tauri', 'Cargo.toml'), '[package]\nname="fixture"\nversion="0.1.0"\n');
  const tauri = detectMiniAppProject({ htmlPath: html(path.join(tauriRoot, 'dist')), sessionCwd: tauriRoot });
  assert.equal(tauri.kind, 'tauri');
  assert.equal(tauri.suggestedRuntime, 'tauri');
  console.log('PASS exact Tauri markers select the existing native runtime');

  const ambiguousRoot = directory('ambiguous');
  write(path.join(ambiguousRoot, 'package.json'), JSON.stringify({ dependencies: { electron: '45.0.0' } }));
  write(path.join(ambiguousRoot, 'src-tauri', 'tauri.conf.json'), '{}');
  write(path.join(ambiguousRoot, 'src-tauri', 'Cargo.toml'), '[package]\nname="ambiguous"\nversion="0.1.0"\n');
  const ambiguous = detectMiniAppProject({ htmlPath: html(ambiguousRoot), sessionCwd: ambiguousRoot });
  assert.equal(ambiguous.kind, 'ambiguous');
  assert.equal(ambiguous.suggestedRuntime, 'hosted-web');
  console.log('PASS conflicting native markers fail safe instead of guessing');

  const externalSession = directory('external-session');
  const externalSource = directory('external-source');
  const external = detectMiniAppProject({ htmlPath: html(externalSource), sessionCwd: externalSession });
  assert.equal(external.inSessionProject, false);
  assert.equal(external.kind, 'simple-html');
  assert.equal(external.projectRoot, fs.realpathSync(externalSource));
  console.log('PASS sources outside the session project do not trigger ancestor scanning');

  const manifestRoot = directory('manifest-project');
  const manifestHtml = html(manifestRoot);
  write(path.join(manifestRoot, 'cortex-miniapp.json'), JSON.stringify({
    schemaVersion: 1,
    name: 'Manifest Fixture',
    entry: 'index.html',
    runtime: { kind: 'electron', adapter: 'cortex-electron-v1', projectRoot: '.' },
    capabilities: ['storage:app', 'background:run'],
    portableDataVersion: 1,
  }));
  const manifestProject = detectMiniAppProject({ htmlPath: manifestHtml, sessionCwd: manifestRoot });
  assert.equal(manifestProject.kind, 'electron');
  assert.equal(manifestProject.confidence, 'exact');
  assert.equal(manifestProject.manifest?.runtime?.adapter, 'cortex-electron-v1');
  assert.throws(() => parseMiniAppManifest({ schemaVersion: 1, entry: 'index.html', capabilities: [], command: 'bash' }), /unsupported field/);
  assert.throws(() => parseMiniAppManifest({ schemaVersion: 1, entry: '../index.html', capabilities: [] }), /cannot leave/);
  assert.throws(() => parseMiniAppManifest({ schemaVersion: 1, entry: 'index.html', runtime: { kind: 'tauri', adapter: 'cortex-electron-v1' } }), /must use adapter cortex-tauri-v1/);
  assert.deepEqual(parseMiniAppManifest({
    schemaVersion: 1, entry: 'index.html', capabilities: [], include: ['data/catalog.json', 'data/catalog.json'],
  }).include, ['data/catalog.json']);
  assert.throws(() => parseMiniAppManifest({ schemaVersion: 1, entry: 'index.html', capabilities: [], include: ['../secret'] }), /cannot leave/);
  console.log('PASS optional manifest is exact-field, path-safe and runtime-adapter pinned');

  const simpleDecision = decideMiniAppRuntime({ project: simple, sourceHash: sourceHash('a') });
  assert.equal(simpleDecision.state, 'hosted');
  assert.equal(simpleDecision.targetRuntime, 'hosted-web');
  assert.equal(simpleDecision.requiresNativeTrust, false);

  const suggestion = decideMiniAppRuntime({
    project: simple,
    sourceHash: sourceHash('b'),
    detectedCapabilities: ['background:run', 'database:sqlite'],
  });
  assert.equal(suggestion.state, 'suggested');
  assert.equal(suggestion.targetRuntime, 'electron');
  assert.equal(suggestion.requiresUserAcceptance, true);
  assert.equal(suggestion.trigger.kind, 'cortex-suggestion');
  if (suggestion.trigger.kind === 'cortex-suggestion') {
    assert.deepEqual(suggestion.trigger.evidence.map((item) => item.capability), ['database:sqlite']);
  }
  assert.equal(shouldSuppressRuntimeSuggestion(suggestion, new Set()), false);
  assert.equal(shouldSuppressRuntimeSuggestion(suggestion, new Set([
    suggestion.trigger.kind === 'cortex-suggestion' ? suggestion.trigger.fingerprint : '',
  ])), true);

  const explicitTauri = decideMiniAppRuntime({
    project: simple,
    sourceHash: sourceHash('c'),
    explicitRequest: { messageId: 'user-message-1', requestedRuntime: 'tauri' },
  });
  assert.equal(explicitTauri.state, 'requested');
  assert.equal(explicitTauri.targetRuntime, 'tauri');
  assert.equal(explicitTauri.requiresUserAcceptance, false);
  assert.equal(explicitTauri.requiresNativeTrust, true);
  assert.equal(explicitTauri.trigger.kind, 'user-request');

  const featureRequestSuggestion = decideMiniAppRuntime({
    project: simple,
    sourceHash: sourceHash('d'),
    detectedCapabilities: ['tasks:schedule'],
  });
  assert.equal(featureRequestSuggestion.state, 'suggested', 'a native feature request suggests expansion instead of authorizing it');
  assert.equal(featureRequestSuggestion.targetRuntime, 'electron');
  assert.equal(featureRequestSuggestion.requiresUserAcceptance, true);

  const hostedBackground = decideMiniAppRuntime({
    project: simple,
    sourceHash: sourceHash('g'),
    detectedCapabilities: ['background:run'],
  });
  assert.equal(hostedBackground.state, 'hosted');
  assert.equal(hostedBackground.targetRuntime, 'hosted-web');

  const rustSuggestion = decideMiniAppRuntime({
    project: simple,
    sourceHash: sourceHash('e'),
    detectedCapabilities: ['native:rust'],
  });
  assert.equal(rustSuggestion.targetRuntime, 'tauri');

  const detectedTauri = decideMiniAppRuntime({ project: tauri, sourceHash: sourceHash('f') });
  assert.equal(detectedTauri.state, 'detected-existing');
  assert.equal(detectedTauri.targetRuntime, 'tauri');
  assert.equal(detectedTauri.requiresUserAcceptance, false);
  assert.equal(detectedTauri.requiresNativeTrust, true);
  console.log('PASS simple default, Cortex suggestion, explicit user request and existing-runtime decisions are distinct');

  const malformedRoot = directory('malformed');
  write(path.join(malformedRoot, 'package.json'), '{not-json');
  const malformed = detectMiniAppProject({ htmlPath: html(malformedRoot), sessionCwd: malformedRoot });
  assert.equal(malformed.kind, 'ambiguous');
  assert.equal(malformed.suggestedRuntime, 'hosted-web');
  console.log('PASS malformed package metadata fails safe to hosted ambiguity');

  assert.equal(latestSessionMiniAppHtml([
    { role: 'user', text: 'Open `/tmp/untrusted.html`.' },
    { role: 'assistant', text: 'Created [Expense app](./simple-expense.html).' },
  ], simpleRoot), `${simpleRoot}${path.sep}./simple-expense.html`, 'renderer nomination stays lexical; server inspection canonicalizes it');
  assert.equal(latestSessionMiniAppHtml([
    { role: 'assistant', text: 'First: `old.html`.' },
    { role: 'assistant', text: 'Current: [new app](</tmp/mini app/new.html>).' },
  ], simpleRoot), '/tmp/mini app/new.html');
  assert.equal(latestSessionMiniAppHtml([
    { role: 'assistant', text: 'The route is `/api/report.html`, not a file artifact.' },
  ], simpleRoot), null);
  assert.deepEqual(sessionMiniAppHtmlCandidates([
    { role: 'assistant', text: `Entry: [index.html](${simpleHtml}).` },
    { role: 'assistant', text: 'Updated the secondary `details.html` only.' },
  ], simpleRoot), [path.join(simpleRoot, 'details.html'), simpleHtml]);
  console.log('PASS session bar keeps older entry candidates when the latest turn mentions only a secondary HTML file');

  const latestOnly = [{ role: 'assistant' as const, text: 'Latest answer', timestamp: '2026-12-02T12:00:00Z' }];
  const withBackfilledHistory = [
    { role: 'assistant' as const, text: `Created [Fixture](${simpleHtml}).`, timestamp: '2026-12-02T11:00:00Z' },
    ...latestOnly,
  ];
  assert.notEqual(
    miniAppSessionTranscriptRevision(latestOnly),
    miniAppSessionTranscriptRevision(withBackfilledHistory),
    'older transcript backfill must invalidate Mini App candidate discovery',
  );
  assert.deepEqual(sessionMiniAppHtmlCandidates(withBackfilledHistory, simpleRoot), [simpleHtml]);
  console.log('PASS older transcript backfill invalidates Mini App candidate discovery');

  let inspectionAttempts = 0;
  const recoveredInspection = await inspectMiniAppSessionCandidates({
    source: { provider: 'codex', slug: 'fixture', sessionId: 'session-1' },
    paths: [simpleHtml],
    retryDelaysMs: [0, 1],
    wait: async () => undefined,
    getBridge: () => ({
      inspect: async () => {
        inspectionAttempts += 1;
        if (inspectionAttempts === 1) throw new Error('host starting');
        return { title: 'Recovered fixture' } as never;
      },
      resolveProject: async () => ({ project: null }),
    }),
  });
  assert.equal(inspectionAttempts, 2);
  assert.equal(recoveredInspection?.path, simpleHtml);
  assert.equal(recoveredInspection?.inspection.title, 'Recovered fixture');
  console.log('PASS session Mini App inspection retries a transient desktop-host startup failure');

  const projectDb = path.join(root, 'state', 'projects.json');
  rememberMiniAppProjectAssociation({
    projectRoot: simpleRoot,
    path: simpleHtml,
    source: { provider: 'codex', slug: 'fixture', sessionId: 'source-session' },
  }, projectDb);
  rememberMiniAppProjectAssociation({
    projectRoot: simpleRoot,
    path: simpleHtml,
    source: { provider: 'codex', slug: 'fixture', sessionId: 'newer-source-session' },
  }, projectDb);
  const rememberedProjects = readMiniAppProjectAssociations(projectDb);
  assert.equal(rememberedProjects.projects.length, 1);
  assert.equal(rememberedProjects.projects[0].source.sessionId, 'newer-source-session');
  if (process.platform !== 'win32') assert.equal(fs.statSync(projectDb).mode & 0o777, 0o600);

  const sharedProjectSelection = await inspectMiniAppSessionCandidates({
    source: { provider: 'codex', slug: 'fixture', sessionId: 'other-session' },
    paths: [],
    retryDelaysMs: [0],
    getBridge: () => ({
      inspect: async () => { throw new Error('no transcript candidate expected'); },
      resolveProject: async () => ({ project: {
        path: simpleHtml,
        source: { provider: 'codex', slug: 'fixture', sessionId: 'source-session' },
        inspection: { title: 'Project fixture' } as never,
      } }),
    }),
  });
  assert.equal(sharedProjectSelection?.source.sessionId, 'source-session');
  assert.equal(sharedProjectSelection?.inspection.title, 'Project fixture');
  console.log('PASS project DB keeps one private association and resolves it across sessions');

  assert.equal(miniAppNativeSetupAction({ runtime: 'electron' }), 'install-hosted');
  assert.equal(miniAppNativeSetupAction({ runtime: 'electron', installedAppId: 'app' }), 'prepare');
  assert.equal(miniAppNativeSetupAction({ runtime: 'electron', installedAppId: 'app', runtimePreparation: { prepared: true } }), 'dependencies');
  assert.equal(miniAppNativeSetupAction({ runtime: 'electron', installedAppId: 'app', runtimePreparation: { prepared: true }, runtimeDependencies: { ready: true } }), 'build');
  assert.equal(miniAppNativeSetupAction({
    runtime: 'electron', installedAppId: 'app', runtimePreparation: { prepared: true }, runtimeDependencies: { ready: true },
    localArtifact: { ready: true, sourceHash: 'a', artifactHash: 'b' }, nativeRuntime: { sourceHash: 'a', artifactHash: 'old' },
  }), 'install-native');
  assert.equal(miniAppNativeSetupAction({
    runtime: 'electron', installedAppId: 'app', runtimePreparation: { prepared: true }, runtimeDependencies: { ready: true },
    localArtifact: { ready: true, sourceHash: 'a', artifactHash: 'b' }, nativeRuntime: { sourceHash: 'a', artifactHash: 'b' },
  }), null);
  assert.equal(miniAppProjectBarKind('hosted-web'), 'webApp');
  assert.equal(miniAppProjectBarKind('electron'), 'electronApp');
  assert.equal(miniAppProjectBarKind('tauri'), 'tauriApp');
  assert.deepEqual(MINIAPP_REQUESTED_ACTION_CONTRACT.install, { uiAction: 'install-as-app', label: 'Install as app' });
  assert.deepEqual(MINIAPP_REQUESTED_ACTION_CONTRACT.preview, { uiAction: 'run', label: 'Run' });
  assert.equal(miniAppNativeSetupLabelKey('install-hosted'), 'installHosted');
  assert.equal(miniAppNativeSetupLabelKey('prepare'), 'prepareNative');
  assert.equal(miniAppNativeSetupLabelKey('dependencies'), 'installDependencies');
  assert.equal(miniAppNativeSetupLabelKey('build'), 'buildNative');
  assert.equal(miniAppNativeSetupLabelKey('install-native'), 'installNative');
  const miniAppBarSource = fs.readFileSync(path.join(process.cwd(), 'components', 'installed-apps', 'MiniAppSessionBar.tsx'), 'utf8');
  assert.match(miniAppBarSource, /miniAppNativeSetupLabelKey\(nativeSetupAction\)/);
  console.log('PASS Mini App toolbar exposes every native setup step until the installed receipt matches');

  const hostedActions = miniAppSessionActionPolicy({ targetRuntime: 'hosted-web' });
  assert.deepEqual(hostedActions, {
    runHosted: true, reloadHosted: true, openUi: true, openCode: true,
    debugHosted: true, installHosted: true, buildInstaller: false, publishToStore: false,
  });
  const unprovenNativeActions = miniAppSessionActionPolicy({ targetRuntime: 'tauri' });
  assert.equal(unprovenNativeActions.buildInstaller, false);
  assert.equal(unprovenNativeActions.publishToStore, false);
  const provenDistributionActions = miniAppSessionActionPolicy({
    targetRuntime: 'electron',
    nativeRuntimeReceipt: true,
    localValidationReceipt: true,
    builderDistributionCapability: true,
  });
  assert.equal(provenDistributionActions.buildInstaller, true);
  assert.equal(provenDistributionActions.publishToStore, true);
  console.log('PASS session action policy keeps hosted controls real and native Build/Publish receipt-gated');

  console.log('PASS installed Mini App foundation verification');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
