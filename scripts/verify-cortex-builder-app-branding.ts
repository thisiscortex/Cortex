// Verifier for Builder's "App name & logo" (lib/builder/app-branding.ts and
// app/api/builder/branding): validation of names and logos, the source files a
// save writes (profile display name, mac .icns, png icon, in-app logo), that
// identity fields never change, that a failed save writes nothing, and that the
// route refuses callers other than the release studio or the Builder agent.
//
// Hermetic: a throwaway git checkout under $HOME (Builder refuses /tmp), seeded
// with this repository's real product profile and icons.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-branding-state-'));
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-branding-project-'));
process.env.CORTEX_PROJECT_DIR = projectDir;
fs.writeFileSync(path.join(projectDir, 'settings.json'), JSON.stringify({ installedProducts: { 'cortex-builder': true } }));
const workspace = fs.mkdtempSync(path.join(os.homedir(), '.cortex-builder-branding-verify-'));
process.env.CORTEX_DEVELOP_WORKSPACE = workspace;

const PROFILE = 'products/cortex/profile.json';
for (const file of [PROFILE, 'assets/icon.png', 'assets/icon.icns']) {
  fs.mkdirSync(path.dirname(path.join(workspace, file)), { recursive: true });
  fs.copyFileSync(path.join(root, file), path.join(workspace, file));
}
execFileSync('git', ['init', '-q'], { cwd: workspace });
execFileSync('git', ['-c', 'user.email=v@example.com', '-c', 'user.name=v', 'add', '-A'], { cwd: workspace });
execFileSync('git', ['-c', 'user.email=v@example.com', '-c', 'user.name=v', 'commit', '-qm', 'seed'], { cwd: workspace });

const branding = await import('../lib/builder/app-branding');
const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');
const route = await import('../app/api/builder/branding/route');
const target = CORTEX_BUILDER_TARGET;

function png(width: number, height = width): string {
  if (process.platform === 'win32') {
    // A genuine decodable PNG, without invoking macOS sips or adding a dependency.
    const chunk = (type: string, bytes: Buffer) => {
      const name = Buffer.from(type);
      let crc = 0xffffffff;
      for (const byte of Buffer.concat([name, bytes])) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      const result = Buffer.alloc(bytes.length + 12);
      result.writeUInt32BE(bytes.length, 0); name.copy(result, 4); bytes.copy(result, 8);
      result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, bytes.length + 8);
      return result;
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
    header[8] = 8; header[9] = 2; // RGB, 8-bit channels, filter 0 for each row.
    const pixels = Buffer.alloc(height * (1 + width * 3), 0x70);
    for (let row = 0; row < height; row++) pixels[row * (1 + width * 3)] = 0;
    return 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-png-'));
  const out = path.join(scratch, 'logo.png');
  execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', String(height), String(width), path.join(root, 'assets/icon.png'), '--out', out], { stdio: 'ignore' });
  const url = `data:image/png;base64,${fs.readFileSync(out).toString('base64')}`;
  fs.rmSync(scratch, { recursive: true, force: true });
  return url;
}
const readProfile = () => JSON.parse(fs.readFileSync(path.join(workspace, PROFILE), 'utf8'));
const sha = (file: string) => createHash('sha256').update(fs.readFileSync(path.join(workspace, file))).digest('hex');
const iconFiles = ['assets/icon.png', PROFILE, 'public/app-logo.png', ...(process.platform === 'darwin' ? ['assets/icon.icns'] : [])];
const expectedIconSize = (sourceSize: number) => process.platform === 'darwin' ? 1024 : sourceSize;

try {
  // ── Validation ──
  assert.equal(branding.parseAppName('  My   App 2.0 '), 'My App 2.0');
  for (const bad of ['', ' ', '-App', 'App.', 'A/B', 'App"', 'x'.repeat(41), 'Appliqué é']) {
    assert.throws(() => branding.parseAppName(bad), branding.BrandingError, `name ${JSON.stringify(bad)} must be refused`);
  }
  assert.throws(() => branding.parseLogo('data:image/jpeg;base64,AAAA'), /PNG/);
  assert.throws(() => branding.parseLogo('data:image/png;base64,AAAA'), /PNG/);
  assert.throws(() => branding.parseLogo(png(256)), /at least 512/);
  assert.throws(() => branding.parseLogo(png(1024, 600)), /square/);
  assert.ok(branding.parseLogo(png(512)).length > 0);

  // ── Read ──
  const before = branding.readAppBranding(target);
  assert.equal(before.supported, true);
  assert.equal(before.name, readProfile().marketingName);
  assert.match(before.logo || '', /^data:image\/png;base64,/);
  const identity = (({ productName, appId, electronUserDataName, stateDirectoryName, browserPartition, browserName }) =>
    ({ productName, appId, electronUserDataName, stateDirectoryName, browserPartition, browserName }))(readProfile());

  // ── Nothing to change / failed save writes nothing ──
  await assert.rejects(branding.updateAppBranding({}, target), /Change the app name or choose a logo/);
  const icnsBefore = sha('assets/icon.icns');
  await assert.rejects(branding.updateAppBranding({ name: 'Okay Name', logo: png(128) }, target), /at least 512/);
  assert.equal(readProfile().marketingName, before.name, 'a refused logo must not save the name either');
  assert.equal(sha('assets/icon.icns'), icnsBefore);

  // ── Name only ──
  const named = await branding.updateAppBranding({ name: 'Acme Studio' }, target);
  assert.deepEqual(named.changed.map(file => file.split(path.sep).join('/')), [PROFILE]);
  let profile = readProfile();
  assert.equal(profile.marketingName, 'Acme Studio');
  assert.equal(profile.branding.documentTitle, 'Acme Studio');
  assert.equal(profile.branding.appIconAlt, 'Acme Studio');
  assert.equal(sha('assets/icon.icns'), icnsBefore, 'a name change leaves the icons alone');

  // ── Logo ──
  const logo = png(768);
  const withLogo = await branding.updateAppBranding({ logo }, target);
  assert.deepEqual(withLogo.changed.map(file => file.split(path.sep).join('/')).sort(), [...iconFiles].sort());
  profile = readProfile();
  assert.equal(profile.branding.appIcon, '/app-logo.png');
  assert.equal(profile.marketingName, 'Acme Studio', 'a logo change keeps the saved name');
  const size = branding.pngSize(fs.readFileSync(path.join(workspace, 'assets/icon.png')));
  assert.deepEqual(size, { width: expectedIconSize(768), height: expectedIconSize(768) });
  if (process.platform === 'darwin') {
    assert.notEqual(sha('assets/icon.icns'), icnsBefore);
    const icnsInfo = execFileSync('/usr/bin/file', [path.join(workspace, 'assets/icon.icns')], { encoding: 'utf8' });
    assert.match(icnsInfo, /Mac OS X icon/);
  } else {
    assert.equal(sha('assets/icon.icns'), icnsBefore, 'Windows preserves the Mac icon');
    assert.deepEqual(fs.readFileSync(path.join(workspace, 'assets/icon.png')), Buffer.from(logo.split(',')[1], 'base64'), 'Windows retains valid source PNG bytes');
  }

  // Identity fields never move: the gate, data dirs and executable stay valid.
  profile = readProfile();
  for (const [key, value] of Object.entries(identity)) assert.equal(profile[key], value, `${key} must not change`);
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: workspace, encoding: 'utf8' }).trim().split('\n');
  assert.equal(status.length, iconFiles.length, 'the save leaves the changes for the user to sync');

  // ── The packaged profile honours the branded display name ──
  const { validateProductProfile } = await import('../electron/product-profile.js');
  assert.equal(validateProductProfile(profile).marketingName, 'Acme Studio');

  // ── Route: only the studio or the Builder agent may write ──
  const foreign = await route.POST(new Request('http://127.0.0.1:31000/api/builder/branding', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Evil' }),
  }));
  assert.equal(foreign.status, 403);
  const studio = await route.POST(new Request('http://127.0.0.1:31000/api/builder/branding', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:31000', origin: 'http://127.0.0.1:31000' },
    body: JSON.stringify({ name: 'Acme Pro', extra: 1 }),
  }));
  assert.equal(studio.status, 400, 'unexpected body fields are refused');
  const ok = await route.POST(new Request('http://127.0.0.1:31000/api/builder/branding', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:31000', origin: 'http://127.0.0.1:31000' },
    body: JSON.stringify({ name: 'Acme Pro' }),
  }));
  assert.equal(ok.status, 200, await ok.clone().text());
  const body = await ok.json() as { branding: { name: string }; workspace: { dirtyFiles: number } };
  assert.equal(body.branding.name, 'Acme Pro');
  assert.equal(body.workspace.dirtyFiles, iconFiles.length);
  const read = await (await route.GET()).json() as { branding: { name: string } };
  assert.equal(read.branding.name, 'Acme Pro');

  // ── logoPath (Builder agent): a path is read only from the MCP caller ──
  const studioHeaders = { 'content-type': 'application/json', 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:31000', origin: 'http://127.0.0.1:31000' };
  const logoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-logo-path-'));
  const logoFile = path.join(logoDir, 'agent-logo.png');
  fs.writeFileSync(logoFile, Buffer.from(png(600).split(',')[1], 'base64'));
  const studioPath = await route.POST(new Request('http://127.0.0.1:31000/api/builder/branding', {
    method: 'POST', headers: studioHeaders, body: JSON.stringify({ logoPath: logoFile }),
  }));
  assert.equal(studioPath.status, 400, 'the studio may not make the server read a path');
  assert.match((await studioPath.json() as { error: string }).error, /Unexpected request field: logoPath/);

  const { builderMcpToken } = await import('../lib/builder/status');
  const mcpHeaders = { 'content-type': 'application/json', 'x-cortex-builder-token': builderMcpToken() };
  const mcpPost = (body: unknown) => route.POST(new Request('http://127.0.0.1:31000/api/builder/branding', {
    method: 'POST', headers: mcpHeaders, body: JSON.stringify(body),
  }));
  const textFile = path.join(logoDir, 'notes.png');
  fs.writeFileSync(textFile, 'not an image');
  const linked = path.join(logoDir, 'linked.png');
  fs.symlinkSync(logoFile, linked);
  for (const [body, pattern] of [
    [{ logoPath: 'agent-logo.png' }, /absolute path/],
    [{ logoPath: path.join(logoDir, 'missing.png') }, /could not be found/],
    [{ logoPath: path.join(root, 'package.json') }, /\.png file/],
    [{ logoPath: textFile }, /must be a PNG image/],
    [{ logoPath: linked }, /regular file, not a link/],
    [{ logoPath: logoFile, logo: png(512) }, /either logo or logoPath/],
  ] as const) {
    const refused = await mcpPost(body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match((await refused.json() as { error: string }).error, pattern);
  }
  const icnsBeforeAgent = sha('assets/icon.icns');
  const agent = await mcpPost({ name: 'Acme Agent', logoPath: logoFile });
  assert.equal(agent.status, 200, await agent.clone().text());
  assert.equal((await agent.json() as { branding: { name: string } }).branding.name, 'Acme Agent');
  if (process.platform === 'darwin') assert.notEqual(sha('assets/icon.icns'), icnsBeforeAgent, 'the agent\'s logo replaced the icons');
  else assert.equal(sha('assets/icon.icns'), icnsBeforeAgent, 'Windows preserves the Mac icon for agent updates too');
  assert.deepEqual(branding.pngSize(fs.readFileSync(path.join(workspace, 'assets/icon.png'))), { width: expectedIconSize(600), height: expectedIconSize(600) });
  fs.rmSync(logoDir, { recursive: true, force: true });

  console.log('Cortex Builder app branding verified: name/logo validation, profile + .icns/.png/in-app logo writes, identity unchanged, atomic refusal, route guard, MCP logoPath.');
} finally {
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(projectDir, { recursive: true, force: true });
}
