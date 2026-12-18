import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, platformAssetsComplete, releaseBody, sourceMarker } from './release-candidate.mjs';

const REPO = 'owner/dist';
const COMMIT = 'a'.repeat(40);
const MARKER = sourceMarker('owner/src', COMMIT);
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

// In-memory GitHub Releases API: just the calls release-candidate.mjs makes.
function fakeGitHub() {
  const state = { releases: [], nextId: 100, nextAsset: 1, files: new Map(), calls: [], latestId: null };
  const json = (value, status = 200) => new Response(value === null ? null : JSON.stringify(value), { status });
  async function fetchImpl(url, init) {
    const { pathname, searchParams } = new URL(url);
    const method = init.method;
    state.calls.push(`${method} ${pathname}`);
    let match;
    if (method === 'GET' && pathname === `/repos/${REPO}/releases/latest`) {
      const latest = state.releases.find((release) => release.id === state.latestId);
      return latest ? json(latest) : json({ message: 'Not Found' }, 404);
    }
    if (method === 'GET' && pathname === `/repos/${REPO}/releases`) {
      const page = Number(searchParams.get('page'));
      return json(page === 1 ? state.releases.map((release) => ({ ...release, assets: [...release.assets] })) : []);
    }
    if (method === 'POST' && pathname === `/repos/${REPO}/releases`) {
      const body = JSON.parse(init.body);
      const release = { id: state.nextId++, assets: [], html_url: `https://example/${body.tag_name}`, ...body };
      state.releases.push(release);
      if (state.onCreate) state.onCreate(release);
      return json(release, 201);
    }
    if ((match = pathname.match(/^\/repos\/owner\/dist\/releases\/(\d+)$/))) {
      const release = state.releases.find((item) => item.id === Number(match[1]));
      if (!release) return json({ message: 'Not Found' }, 404);
      if (method === 'GET') return json(release);
      if (method === 'PATCH') {
        const body = JSON.parse(init.body);
        Object.assign(release, body);
        if (body.make_latest === 'true') state.latestId = release.id;
        return json(release);
      }
      if (method === 'DELETE') { state.releases = state.releases.filter((item) => item !== release); return json(null, 204); }
    }
    if ((match = pathname.match(/^\/repos\/owner\/dist\/releases\/assets\/(\d+)$/))) {
      const id = Number(match[1]);
      if (method === 'GET') return new Response(state.files.get(id));
      if (method === 'DELETE') {
        for (const release of state.releases) release.assets = release.assets.filter((asset) => asset.id !== id);
        return json(null, 204);
      }
    }
    if (method === 'POST' && (match = pathname.match(/^\/repos\/owner\/dist\/releases\/(\d+)\/assets$/))) {
      const release = state.releases.find((item) => item.id === Number(match[1]));
      const bytes = Buffer.from(init.body);
      const asset = addAsset(release, searchParams.get('name'), bytes, searchParams.get('label') || '');
      return json(asset, 201);
    }
    return json({ message: `unhandled ${method} ${pathname}` }, 500);
  }
  function addAsset(release, name, content, label = '') {
    const bytes = Buffer.from(content);
    const asset = { id: state.nextAsset++, name, label, state: 'uploaded', digest: `sha256:${sha(bytes)}` };
    state.files.set(asset.id, bytes);
    release.assets.push(asset);
    return asset;
  }
  return { state, fetchImpl, addAsset };
}

const openArgs = (platform, extra = []) => ['open', '--repo', REPO, '--tag', 'cortex-v1.0.1', '--target', 'main',
  '--source-repo', 'owner/src', '--commit', COMMIT, '--prerelease', 'false', '--platform', platform,
  '--conflicts', platform === 'macos' ? 'Cortex-arm64.zip,Cortex-x64.zip,install.sh' : 'Cortex-win-x64.zip,install.ps1', ...extra];
const finalizeArgs = (id, require = 'macos,windows') => ['finalize', '--repo', REPO, '--id', String(id), '--tag', 'cortex-v1.0.1',
  '--product', 'Cortex', '--require', require, '--prerelease', 'false'];
const run = (gh, args) => main(args, { token: 't', fetchImpl: gh.fetchImpl });

function uploadMac(gh, release, support = 'mac-support', { installer = true } = {}) {
  for (const name of ['Cortex-arm64.zip', 'Cortex-x64.zip']) gh.addAsset(release, name, name);
  if (!release.assets.some((asset) => asset.name === 'support.tar.gz')) gh.addAsset(release, 'support.tar.gz', support, 'macos');
  if (installer) gh.addAsset(release, 'Cortex-Installer.dmg', 'dmg');
  gh.addAsset(release, 'install.sh', 'install.sh');
}
function uploadWindows(gh, release, support = 'win-support', { installer = true } = {}) {
  gh.addAsset(release, 'Cortex-win-x64.zip', 'zip');
  if (!release.assets.some((asset) => asset.name === 'support.tar.gz')) gh.addAsset(release, 'support.tar.gz', support, 'windows');
  gh.addAsset(release, 'install.ps1', 'ps1');
  if (installer) gh.addAsset(release, 'Cortex-Installer.exe', 'exe');
  gh.addAsset(release, 'installer-artifacts.json', `﻿${JSON.stringify({
    'Cortex-win-x64.zip': sha('zip'), 'support.tar.gz': sha(support), 'install.ps1': sha('ps1'),
  })}`);
}

test('public W3I distribution waits for both platforms then owns Latest', async () => {
  const gh = fakeGitHub();
  const w3i = args => args.map(value => value.replaceAll('Cortex', 'W3I').replace('cortex-v', 'w3i-v'));
  const { id } = await run(gh, w3i(openArgs('macos')));
  const release = gh.state.releases[0];
  assert.match(release.body, /^W3I build from /);
  assert.ok(release.body.includes(MARKER));
  assert.equal(release.target_commitish, 'main');
  const finalize = w3i(finalizeArgs(id));
  for (const name of ['W3I-arm64.zip', 'W3I-x64.zip', 'support.tar.gz', 'install.sh']) gh.addAsset(release, name, name);
  assert.equal((await run(gh, finalize)).published, false);
  assert.equal((await run(gh, w3i(openArgs('windows')))).id, id);
  const checksums = { 'support.tar.gz': sha('support.tar.gz') };
  for (const name of ['W3I-win-x64.zip', 'install.ps1', 'W3I-Installer.exe']) {
    gh.addAsset(release, name, name);
    checksums[name] = sha(name);
  }
  gh.addAsset(release, 'installer-artifacts.json', JSON.stringify(checksums));
  assert.equal((await run(gh, finalize)).published, false);
  gh.addAsset(release, 'W3I-Installer.dmg', 'dmg');
  assert.equal((await run(gh, finalize)).published, true);
  assert.equal(release.make_latest, 'true');
});

test('the first platform opens a draft candidate and the second joins it', async () => {
  const gh = fakeGitHub();
  const mac = await run(gh, openArgs('macos'));
  assert.equal(mac.draft, true);
  assert.equal(mac.created, true);
  assert.equal(gh.state.releases[0].name, 'cortex-v1.0.1 (release candidate)');
  assert.equal(gh.state.releases[0].body, releaseBody('owner/src', COMMIT));
  assert.match(gh.state.releases[0].body, /^Cortex build from https:\/\/github\.com\/owner\/src\/commit\/a{40}\n\n<!-- cortex-builder-source owner\/src@a{40} -->$/);
  const win = await run(gh, openArgs('windows'));
  assert.deepEqual([win.id, win.created], [mac.id, false]);
  assert.equal(gh.state.releases.length, 1);
});

test('two runs that create drafts at the same moment converge on the oldest', async () => {
  const gh = fakeGitHub();
  // The other platform's draft appears while this run is creating its own.
  gh.state.onCreate = () => {
    gh.state.onCreate = null;
    gh.state.releases.unshift({ id: 50, tag_name: 'cortex-v1.0.1', draft: true, prerelease: false, body: MARKER, assets: [] });
  };
  const result = await run(gh, openArgs('macos'));
  assert.equal(result.id, 50);
  assert.deepEqual(gh.state.releases.map((release) => release.id), [50]);
});

test('a draft from another commit or channel is refused, never adopted', async () => {
  const gh = fakeGitHub();
  gh.state.releases.push({ id: 7, tag_name: 'cortex-v1.0.1', draft: true, prerelease: false, body: 'other commit', assets: [] });
  await assert.rejects(run(gh, openArgs('macos')), /made from another commit.*gh release delete/);
  gh.state.releases[0].body = MARKER;
  gh.state.releases[0].prerelease = true;
  await assert.rejects(run(gh, openArgs('macos')), /different production\/development channel/);
});

test('a published release accepts only a platform that has not uploaded yet', async () => {
  const gh = fakeGitHub();
  const release = { id: 9, tag_name: 'cortex-v1.0.1', draft: false, prerelease: false, body: MARKER, assets: [] };
  gh.state.releases.push(release);
  uploadWindows(gh, release);
  assert.equal((await run(gh, openArgs('macos'))).draft, false);
  await assert.rejects(run(gh, openArgs('windows')), /already published with windows assets/);
});

test('the candidate publishes only when the last platform finishes', async () => {
  const gh = fakeGitHub();
  const { id } = await run(gh, openArgs('macos'));
  const release = gh.state.releases[0];
  uploadMac(gh, release);
  const first = await run(gh, finalizeArgs(id));
  assert.deepEqual([first.published, first.waiting], [false, ['windows']]);
  assert.equal(release.draft, true);
  uploadWindows(gh, release);
  const second = await run(gh, finalizeArgs(id));
  assert.deepEqual([second.published, second.waiting], [true, []]);
  assert.deepEqual([release.draft, release.name, release.make_latest], [false, 'cortex-v1.0.1', 'true']);
});

test('Windows checksums follow the shared support bundle on the release; other mismatches stop the release', async () => {
  const gh = fakeGitHub();
  const { id } = await run(gh, openArgs('macos'));
  const release = gh.state.releases[0];
  uploadMac(gh, release, 'mac-support');
  // Windows keeps the bundle already on the release, but its declaration was
  // written from its own local build.
  uploadWindows(gh, release, 'win-support');
  assert.equal(release.assets.filter((asset) => asset.name === 'support.tar.gz').length, 1);
  assert.equal((await run(gh, finalizeArgs(id))).published, true);
  const declared = release.assets.find((asset) => asset.name === 'installer-artifacts.json');
  assert.equal(JSON.parse(gh.state.files.get(declared.id))['support.tar.gz'], sha('mac-support'));

  const broken = fakeGitHub();
  const opened = await run(broken, openArgs('windows'));
  const candidate = broken.state.releases[0];
  uploadMac(broken, candidate);
  uploadWindows(broken, candidate);
  candidate.assets = candidate.assets.filter((asset) => asset.name !== 'install.ps1');
  broken.addAsset(candidate, 'install.ps1', 'tampered');
  await assert.rejects(run(broken, finalizeArgs(opened.id)), /install\.ps1 on the release does not match/);
  assert.equal(candidate.draft, true);
});

test('a single-platform requirement publishes as soon as that platform is complete', async () => {
  const gh = fakeGitHub();
  const { id } = await run(gh, openArgs('macos'));
  uploadMac(gh, gh.state.releases[0]);
  assert.equal((await run(gh, finalizeArgs(id, 'macos'))).published, true);
});

test('platform completeness names exactly what is missing', () => {
  assert.deepEqual(platformAssetsComplete('macos', 'Cortex', new Set(['Cortex-arm64.zip'])), ['Cortex-x64.zip', 'support.tar.gz', 'install.sh']);
  assert.deepEqual(platformAssetsComplete('windows', 'Cortex', new Set(['support.tar.gz'])), ['Cortex-win-<arch>.zip', 'install.ps1', 'installer-artifacts.json']);
  assert.deepEqual(platformAssetsComplete('windows', 'Cortex', new Set(['Cortex-win-arm64.zip', 'support.tar.gz', 'install.ps1', 'installer-artifacts.json'])), []);
  assert.deepEqual(platformAssetsComplete('macos', 'W3I', new Set(['W3I-arm64.zip', 'W3I-x64.zip', 'support.tar.gz', 'W3I-Installer.dmg', 'install.sh']), { installers: true }), []);
  assert.deepEqual(platformAssetsComplete('windows', 'W3I', new Set(['W3I-win-x64.zip', 'support.tar.gz', 'install.ps1', 'installer-artifacts.json']), { installers: true }), ['W3I-Installer.exe']);
});

test('a complete release published outside the candidate becomes Latest only if it is newer', async () => {
  const gh = fakeGitHub();
  gh.state.releases.push({ id: 5, tag_name: 'cortex-v1.0.0', draft: false, prerelease: false, body: 'older', assets: [] });
  gh.state.latestId = 5;
  // An older Windows script published this one directly, so it never became Latest.
  const release = { id: 9, tag_name: 'cortex-v1.0.1', draft: false, prerelease: false, body: MARKER, assets: [] };
  gh.state.releases.push(release);
  uploadWindows(gh, release, 'win-support');
  uploadMac(gh, release);
  assert.equal((await run(gh, finalizeArgs(9))).published, true);
  assert.equal(gh.state.latestId, 9);

  const older = fakeGitHub();
  older.state.releases.push({ id: 20, tag_name: 'cortex-v2.0.0', draft: false, prerelease: false, body: 'newer', assets: [] });
  older.state.latestId = 20;
  const stale = { id: 9, tag_name: 'cortex-v1.0.1', draft: false, prerelease: false, body: MARKER, assets: [] };
  older.state.releases.push(stale);
  uploadWindows(older, stale, 'win-support');
  uploadMac(older, stale);
  await run(older, finalizeArgs(9));
  assert.equal(older.state.latestId, 20, 'finishing an older tag must not move Latest backwards');
});

test('the command line takes the token on stdin and reports errors as JSON', () => {
  const script = fileURLToPath(new URL('./release-candidate.mjs', import.meta.url));
  const env = { ...process.env, GITHUB_TOKEN: 'ignored-environment-token' };
  const invalid = spawnSync(process.execPath, [script, 'asset', '--repo', 'not a repo', '--id', '1', '--name', 'x'], { input: 'stdin-token', env, encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.deepEqual(JSON.parse(invalid.stdout), { error: '--repo must be owner/name' });
  const missing = spawnSync(process.execPath, [script, 'asset', '--repo', REPO, '--id', '1', '--name', 'x'], { input: '', env, encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(JSON.parse(missing.stdout).error, /token is required on stdin/, 'an environment token must not be used');
});

test('a production release waits for both graphical installers; a prerelease does not need them', async () => {
  const gh = fakeGitHub();
  const { id } = await run(gh, openArgs('macos'));
  const release = gh.state.releases[0];
  uploadMac(gh, release, 'mac-support', { installer: false });
  uploadWindows(gh, release, 'mac-support', { installer: false });
  const waiting = await run(gh, finalizeArgs(id));
  assert.deepEqual([waiting.published, waiting.waiting], [false, ['macos', 'windows']]);
  assert.equal(release.draft, true, 'the website download links would 404 without the installers');
  gh.addAsset(release, 'Cortex-Installer.dmg', 'dmg');
  gh.addAsset(release, 'Cortex-Installer.exe', 'exe');
  assert.equal((await run(gh, finalizeArgs(id))).published, true);

  const development = fakeGitHub();
  development.state.releases.push({ id: 3, tag_name: 'cortex-v1.0.1', draft: true, prerelease: true, body: MARKER, assets: [] });
  uploadMac(development, development.state.releases[0], 'mac-support', { installer: false });
  const result = await run(development, ['finalize', '--repo', REPO, '--id', '3', '--tag', 'cortex-v1.0.1', '--product', 'Cortex', '--require', 'macos', '--prerelease', 'true']);
  assert.equal(result.published, true);
});

test('--installers false publishes a private-repository release without the graphical installers', async () => {
  const gh = fakeGitHub();
  const { id } = await run(gh, openArgs('macos'));
  const release = gh.state.releases[0];
  uploadMac(gh, release, 'mac-support', { installer: false });
  const result = await run(gh, [...finalizeArgs(id, 'macos'), '--installers', 'false']);
  assert.equal(result.published, true);
  assert.equal(release.draft, false);
  assert.equal(release.make_latest, 'true');
});

test('--make-latest false publishes without taking the Latest badge from the other product', async () => {
  const gh = fakeGitHub();
  const { id } = await run(gh, openArgs('macos'));
  const release = gh.state.releases[0];
  gh.state.latestId = 99;
  uploadMac(gh, release, 'mac-support', { installer: false });
  const result = await run(gh, [...finalizeArgs(id, 'macos'), '--installers', 'false', '--make-latest', 'false']);
  assert.equal(result.published, true);
  assert.equal(release.draft, false);
  assert.equal(release.make_latest, 'false');
  assert.equal(gh.state.latestId, 99, 'Latest must stay with the other product');
  await assert.rejects(run(gh, [...finalizeArgs(id, 'macos'), '--make-latest', 'maybe']), /make-latest must be true or false/);
});

test('local release dependency install leaves installed and checkout config alone', (t) => {
  const read = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-setup-')));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const installed = path.join(cwd, 'installed.env');
  const local = path.join(cwd, '.env');
  const windows = process.platform === 'win32';
  const script = windows ? 'setup.ps1' : 'setup.command';
  // Run the actual lifecycle command and config block without installing Python or voice dependencies.
  const setup = read(script);
  const start = setup.indexOf(windows ? "Step 'App config'" : 'step "App config"');
  const end = setup.indexOf(windows ? "Step 'Other prerequisites'" : 'step "Other prerequisites"');
  assert.ok(start >= 0 && end > start);
  const header = windows
    ? '$CONFIG_FILE = $env:CORTEX_INSTALL_CONFIG\nfunction Step {}\nfunction Ok {}\nfunction Warn { throw "config failed" }'
    : 'CONFIG="$CORTEX_INSTALL_CONFIG"\nstep() { :; }; ok() { :; }; warn() { exit 1; }';
  const marker = windows ? 'Set-Content ran yes' : 'echo yes > ran';
  fs.writeFileSync(path.join(cwd, script), [header, setup.slice(start, end), marker].join('\n'));
  const { postinstall } = JSON.parse(read('package.json')).scripts;
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'setup-test', scripts: { postinstall } }));
  const env = { ...process.env, HOME: cwd, USERPROFILE: cwd, CORTEX_INSTALL_CONFIG: installed,
    SOCKET_SHARED_SECRET: 'fixture', SOCKET_SERVER_URL: 'http://localhost' };
  for (const key of ['SETUP_SKIP_INSTALL', 'CI', 'CORTEX_BUILDER_RELEASE']) delete env[key];
  function run(command, args) {
    const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    fs.unlinkSync(path.join(cwd, 'ran')); // fail if lifecycle scripts were skipped
  }
  for (const exists of [false, true]) {
    if (exists) {
      fs.writeFileSync(installed, 'CORTEX_PROJECT_DIR="original"\n');
      fs.writeFileSync(local, 'CUSTOM_SETTING=keep\n');
    }
    run('bun', ['install', '--frozen-lockfile']);
    if (exists) {
      assert.equal(fs.readFileSync(installed, 'utf8'), 'CORTEX_PROJECT_DIR="original"\n');
      assert.equal(fs.readFileSync(local, 'utf8'), 'CUSTOM_SETTING=keep\n');
    } else {
      assert.ok(!fs.existsSync(installed) && !fs.existsSync(local));
    }
  }
  if (windows) run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]);
  else run('bash', [script]);
  for (const file of [installed, local]) {
    assert.ok(fs.readFileSync(file, 'utf8').includes('CORTEX_PROJECT_DIR="' + cwd + '"'));
  }
});
