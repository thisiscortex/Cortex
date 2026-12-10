import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-response-style-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');

try {
  const appRoot = path.join(process.env.CORTEX_APPS_ROOT, 'i-have-adhd');
  const current = path.join(appRoot, 'current');
  fs.mkdirSync(path.join(current, 'skills', 'i-have-adhd'), { recursive: true });
  fs.writeFileSync(path.join(current, 'cortex-app.json'), JSON.stringify({
    schemaVersion: 1, id: 'i-have-adhd', name: 'I Have ADHD', kind: 'addon', version: '0.1.0', cortexApiRange: '>=1.6 <2',
    install: { strategy: 'package-only' },
    surfaces: { settings: false, responseStyles: [{ id: 'i-have-adhd', title: 'ADHD-friendly', entry: 'skills/i-have-adhd/SKILL.md', activation: 'installed', command: 'i-have-adhd', normalAliases: ['normal mode', 'stop adhd mode'] }] },
    permissions: [],
  }));
  fs.writeFileSync(path.join(current, 'skills', 'i-have-adhd', 'SKILL.md'), 'Use scannable, complete ADHD-friendly formatting.');
  fs.writeFileSync(path.join(appRoot, 'install-state.json'), JSON.stringify({ schemaVersion: 1, id: 'i-have-adhd', status: 'installed' }));

  const { validateCortexAppManifest, CORTEX_APP_API_VERSION } = await import('../lib/appstore/manifest');
  const { assertInstalledResponseStyleBodies } = await import('../lib/response-style/discovery');
  const { resolveResponseStyleForTurn } = await import('../lib/response-style/resolve');
  const { setDefaultResponseStyle } = await import('../lib/response-style/settings');
  const { queueResponseStyleActivation, responseStyleSettings, clearResponseStyleForApp } = await import('../lib/response-style/settings');
  const { getSessionSettings, setSessionSettings, setScopedSessionSettings } = await import('../lib/session-settings');
  const { parseResponseStyleCommand, responseStyleOverrideForCommand } = await import('../lib/response-style/commands');
  const route = await import('../app/api/response-styles/settings/route');
  // Response styles shipped in API 1.6 and are never withdrawn, so this is a
  // FLOOR, not a pin. It was written as `=== 6` and had already been failing
  // since 1.7; an equality here fails on every unrelated minor bump, which
  // teaches the next person to ignore this verifier rather than read it.
  assert.ok(CORTEX_APP_API_VERSION.minor >= 6, 'response styles require API 1.6 or newer');
  assert.throws(() => validateCortexAppManifest({ schemaVersion: 1, id: 'bad', name: 'Bad', kind: 'addon', version: '0.1.0', cortexApiRange: '>=1.5 <2', install: { strategy: 'package-only' }, surfaces: { settings: false, responseStyles: [{ id: 'bad', title: 'Bad', entry: 'a.md', activation: 'installed' }] }, permissions: [] }));
  const headers = { host: '127.0.0.1:3100', origin: 'http://127.0.0.1:3100', 'x-cortex-response-style': '1', 'content-type': 'application/json' };
  const put = await route.PUT(new Request('http://127.0.0.1:3100/api/response-styles/settings', { method: 'PUT', headers, body: JSON.stringify({ style: { appId: 'i-have-adhd', styleId: 'i-have-adhd' } }) }));
  assert.equal(put.status, 200);
  assert.equal((await put.json()).settings.selectedStyleId, 'i-have-adhd');
  const rejected = await route.PUT(new Request('http://127.0.0.1:3100/api/response-styles/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ style: null }) }));
  assert.equal(rejected.status, 403);
  assert.match(resolveResponseStyleForTurn({ provider: 'claude', sessionId: 's' }).systemPrompt, /ADHD-friendly/);
  setScopedSessionSettings({ provider: 'claude', providerHomeKey: 'claude-home', sessionId: 'shared-id' }, { responseStyleOverride: 'normal' });
  setScopedSessionSettings({ provider: 'codex', providerHomeKey: 'codex-home', sessionId: 'shared-id' }, { responseStyleOverride: 'inherit' });
  assert.match(resolveResponseStyleForTurn({ provider: 'claude', providerHomeKey: 'claude-home', sessionId: 'shared-id' }).systemPrompt, /Normal output/);
  assert.match(resolveResponseStyleForTurn({ provider: 'codex', providerHomeKey: 'codex-home', sessionId: 'shared-id' }).systemPrompt, /ADHD-friendly/,
    'same session ID in another provider/home must keep its own style override');
  const manifest = JSON.parse(fs.readFileSync(path.join(current, 'cortex-app.json'), 'utf8'));
  const bodyPath = path.join(current, 'skills', 'i-have-adhd', 'SKILL.md');
  const outside = path.join(root, 'outside-marker.md');
  fs.writeFileSync(outside, 'OUTSIDE MARKER');
  fs.unlinkSync(bodyPath);
  fs.symlinkSync(outside, bodyPath);
  assert.throws(() => assertInstalledResponseStyleBodies(manifest, current));
  assert.doesNotMatch(resolveResponseStyleForTurn({ provider: 'claude', sessionId: 's' }).systemPrompt, /OUTSIDE MARKER/);
  fs.unlinkSync(bodyPath);
  fs.writeFileSync(bodyPath, 'Use scannable, complete ADHD-friendly formatting.');
  const skillsPath = path.join(current, 'skills');
  const outsideDir = path.join(root, 'outside-dir');
  fs.mkdirSync(path.join(outsideDir, 'i-have-adhd'), { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'i-have-adhd', 'SKILL.md'), 'PARENT MARKER');
  fs.rmSync(skillsPath, { recursive: true, force: true });
  fs.symlinkSync(outsideDir, skillsPath);
  assert.throws(() => assertInstalledResponseStyleBodies(manifest, current));
  assert.doesNotMatch(resolveResponseStyleForTurn({ provider: 'claude', sessionId: 's' }).systemPrompt, /PARENT MARKER/);
  fs.unlinkSync(skillsPath);
  fs.mkdirSync(path.dirname(bodyPath), { recursive: true });
  fs.writeFileSync(bodyPath, 'x'.repeat(16 * 1024 + 1));
  assert.throws(() => assertInstalledResponseStyleBodies(manifest, current));
  fs.writeFileSync(bodyPath, 'Use scannable, complete ADHD-friendly formatting.');
  setSessionSettings('s', { responseStyleOverride: 'normal' });
  assert.match(resolveResponseStyleForTurn({ provider: 'claude', sessionId: 's' }).systemPrompt, /Normal output/);
  setSessionSettings('s', { responseStyleOverride: 'inherit' });
  setDefaultResponseStyle(null);
  assert.match(resolveResponseStyleForTurn({ provider: 'claude', sessionId: 's' }).systemPrompt, /prior Cortex-managed installed response-style defaults/,
    'global Normal/uninstall must suppress stale provider-resume style context');
  assert.equal(resolveResponseStyleForTurn({ provider: 'kimi', sessionId: 's' }).systemPrompt, '');
  for (const [input, expected] of [['normal mode', 'normal'], ['stop adhd mode', 'normal'], ['/i-have-adhd on', 'on'], ['/i-have-adhd off', 'off'], ['/i-have-adhd status', 'status']] as const) {
    assert.equal(parseResponseStyleCommand(input, 'claude')?.kind, expected);
  }
  assert.equal(parseResponseStyleCommand('Please say "normal mode"', 'claude'), null, 'quoted text must not mutate a style');
  assert.deepEqual(responseStyleOverrideForCommand(parseResponseStyleCommand('/i-have-adhd on', 'claude')!), { appId: 'i-have-adhd', styleId: 'i-have-adhd' });
  queueResponseStyleActivation({ appId: 'i-have-adhd', styleId: 'i-have-adhd' }, false);
  assert.equal(responseStyleSettings().selectedStyleId, 'i-have-adhd', 'pending activation reconciles after a crash boundary');
  setSessionSettings('explicit', { responseStyleOverride: { appId: 'i-have-adhd', styleId: 'i-have-adhd' } });
  clearResponseStyleForApp('i-have-adhd');
  assert.equal(getSessionSettings('explicit').responseStyleOverride, 'inherit', 'uninstall removes explicit app references');
  console.log('PASS: response-style manifest/API/default/override/provider guards');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
