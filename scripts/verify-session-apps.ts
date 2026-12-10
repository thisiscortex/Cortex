// Verifier for the session apps toolbar's pure rules (components/session-apps):
// the message that turns a conversation into a mini app, the folder that app is
// remembered by, and the status shown for each app.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { miniAppRunRow, miniAppRunRows, isMiniAppActive, matchesMiniAppQuery } from '../components/session-apps/miniAppRunModel';
import { miniAppFolderName, newMiniAppLocation, newMiniAppPrompt, sessionAppFolder } from '../components/session-apps/newMiniAppPrompt';
import type { MiniAppSummary } from '../components/cortex-builder/mini-app/useMiniApps';
import type { InstalledAppRunState } from '../components/installed-apps/types';
import { installedAppAuthoringIntent } from '../lib/installed-apps/authoring-guidance';
import { isAppOwnedFolder, newestSessionApp, sessionAppParent } from '../lib/installed-apps/session-apps-dir';
import { readMiniAppProjectAssociations, rememberMiniAppProjectAssociation } from '../lib/installed-apps/project-associations';

// Folder names stay plain ASCII, bounded, and never empty.
assert.equal(miniAppFolderName('Campaign planner', 'ab12'), 'campaign-planner-ab12');
assert.equal(miniAppFolderName('Réunion équipe été pour la campagne', 'ab12'), 'reunion-equipe-ete-pour-ab12');
assert.equal(miniAppFolderName('  ../../  ', 'ab12'), 'mini-app-ab12');
assert.match(miniAppFolderName('x'.repeat(200), 'ab12'), /^x{40}-ab12$/);

// The dialog shows where the app goes: the same folder the prompt asks for.
assert.equal(newMiniAppLocation('conversation', '/Users/me/work/site/', 'planner-ab12'), '~/work/site/mini-apps/planner-ab12/');
assert.equal(newMiniAppLocation('session', '/work/site/mini-apps/old-cd34', 'planner-ab12'), '/work/site/mini-apps/planner-ab12/', 'beside the current app, never inside it');
assert.equal(newMiniAppLocation('conversation', 'C:\\work\\site', 'planner-ab12'), 'C:\\work\\site\\mini-apps\\planner-ab12\\');
assert.equal(newMiniAppLocation('conversation', undefined, 'planner-ab12'), 'mini-apps/planner-ab12/');
assert.equal(newMiniAppLocation('project', '/work/site', 'planner-ab12'), '~/Documents/Cortex Mini Apps/');

// The prompt must still be recognised as app authoring, without asking for a
// native runtime or native capabilities the user never mentioned.
for (const [idea, fromConversation] of [['Campaign planner', true], ['', true], ['Campaign planner', false]] as const) {
  const prompt = newMiniAppPrompt({ idea, folder: 'campaign-planner-ab12', fromConversation });
  const intent = installedAppAuthoringIntent(prompt);
  assert.equal(intent.appRequested, true);
  assert.equal(intent.nativeRuntimeRequested, null);
  assert.deepEqual(intent.nativeCapabilitiesRequested, []);
  assert.ok(prompt.includes('./mini-apps/campaign-planner-ab12/'));
  assert.equal(prompt.includes('from this conversation'), fromConversation);
}

// Choosing Electron or Tauri in the New app dialog asks for exactly that runtime.
for (const runtime of ['electron', 'tauri'] as const) {
  const prompt = newMiniAppPrompt({ idea: 'Campaign planner', folder: 'campaign-planner-ab12', fromConversation: false, runtime });
  const intent = installedAppAuthoringIntent(prompt);
  assert.equal(intent.appRequested, true);
  assert.equal(intent.nativeRuntimeRequested, runtime);
  assert.ok(prompt.includes('index.html'));
  assert.equal(prompt.includes('window.cortexApp.storage'), runtime === 'electron', 'Tauri has no Cortex storage bridge');
}

// Only an app made from the conversation gets its own folder.
assert.equal(sessionAppFolder('/work/site', '/work/site/mini-apps/planner-ab12/index.html'), '/work/site/mini-apps/planner-ab12');
assert.equal(sessionAppFolder('/work/site/', '/work/site/index.html'), '/work/site');
assert.equal(sessionAppFolder('/work/site', '/work/site/public/pages/index.html'), '/work/site');
assert.equal(sessionAppFolder('C:\\work\\site', 'C:\\work\\site\\mini-apps\\planner-ab12\\index.html'), 'C:\\work\\site\\mini-apps\\planner-ab12');

const app = { key: 'a', name: 'Focus timer', path: '/work/timer', installedAppId: 'timer' } as MiniAppSummary;
const state = (patch: Partial<InstalledAppRunState>) => ({ id: 'timer', windows: 0, background: false, dev: null, ...patch }) as InstalledAppRunState;
assert.equal(miniAppRunRow(app, null, false).status, 'idle');
assert.deepEqual(miniAppRunRow(app, null, true).surfaces, ['preview']);
assert.deepEqual(miniAppRunRow(app, state({ windows: 1, background: true }), false).surfaces, ['window', 'background']);
assert.deepEqual(miniAppRunRow(app, state({ windows: 0, nativeRunning: true }), false).surfaces, ['app']);
const starting = miniAppRunRow(app, state({ dev: { state: 'starting', running: false } as InstalledAppRunState['dev'] }), false);
assert.equal(starting.status, 'starting');
assert.equal(isMiniAppActive(starting), true);
const failed = miniAppRunRow(app, state({ dev: { state: 'failed', running: false, message: 'boom' } as InstalledAppRunState['dev'] }), false);
assert.equal(failed.status, 'failed');
assert.equal(failed.message, 'boom');
assert.equal(miniAppRunRows([app], [state({ windows: 1 })], new Set())[0].status, 'running');
assert.equal(matchesMiniAppQuery(failed, 'FOCUS'), true);
assert.equal(matchesMiniAppQuery(failed, 'budget'), false);

// An app made from one conversation is never remembered for the whole folder.
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-apps-')));
const index = path.join(work, 'projects.json');
const source = { provider: 'claude' as const, slug: 'work', sessionId: 'one' };
const own = path.join(work, 'index.html');
const made = path.join(work, 'mini-apps', 'planner-ab12', 'index.html');
fs.mkdirSync(path.dirname(made), { recursive: true });
fs.writeFileSync(own, '<title>own</title>');
fs.writeFileSync(made, '<title>made</title>');
rememberMiniAppProjectAssociation({ projectRoot: work, path: own, source }, index);
rememberMiniAppProjectAssociation({ projectRoot: work, path: made, source: { ...source, sessionId: 'two' } }, index);
assert.deepEqual(readMiniAppProjectAssociations(index).projects.map((item) => item.path), [own]);
// Its own folder still remembers it.
rememberMiniAppProjectAssociation({ projectRoot: path.dirname(made), path: made, source }, index);
assert.equal(readMiniAppProjectAssociations(index).projects.length, 2);
fs.rmSync(work, { recursive: true, force: true });

// A folder with no app of its own stands for the newest one made from a conversation there.
const listed = [
  { path: '/work/site/mini-apps/old-ab12', updatedAt: '2026-01-01T00:00:00.000Z' },
  { path: '/work/site/mini-apps/new-ab12', updatedAt: '2026-02-01T00:00:00.000Z' },
  { path: '/work/site-two/mini-apps/other-ab12', updatedAt: '2026-03-01T00:00:00.000Z' },
];
assert.equal(newestSessionApp(listed, (folder) => folder === '/work/site')?.path, '/work/site/mini-apps/new-ab12');
assert.equal(newestSessionApp(listed, (folder) => folder === '/work'), null);

assert.equal(sessionAppParent('/work/site/mini-apps/new-ab12'), '/work/site');
assert.equal(sessionAppParent('C:\\work\\site\\mini-apps\\new-ab12'), 'C:/work/site');
assert.equal(sessionAppParent('/work/site'), null);

// Only a folder that exists for one app may be removed with it.
assert.equal(isAppOwnedFolder('/home/u/Documents/Cortex Mini Apps/dice-1f1577', '/home/u/Documents/Cortex Mini Apps'), true);
assert.equal(isAppOwnedFolder('/home/u/Documents/Cortex Mini Apps/dice/sub', '/home/u/Documents/Cortex Mini Apps'), false);
assert.equal(isAppOwnedFolder('/home/u/Documents/Cortex Mini Apps', '/home/u/Documents/Cortex Mini Apps'), false);
assert.equal(isAppOwnedFolder('/work/site/mini-apps/planner-ab12', '/home/u/Documents/Cortex Mini Apps'), true);
assert.equal(isAppOwnedFolder('/work/site/mini-apps/shared', '/home/u/Documents/Cortex Mini Apps'), false);
assert.equal(isAppOwnedFolder('/work/site', '/home/u/Documents/Cortex Mini Apps'), false);

// Asking to expand an app into a native one must carry the native layout rules.
for (const request of ['Expand this mini app into an Electron app', 'convert the app to Electron', 'turn this app into an electron desktop app', 'expand this app into an Electron app']) {
  const intent = installedAppAuthoringIntent(request);
  assert.equal(intent.nativeRuntimeRequested, 'electron', request);
}

console.log('session apps toolbar rules: ok');
