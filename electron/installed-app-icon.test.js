'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  iconSvg,
  pngBytes,
  registerMacApplicationBundle,
  safeMacBundleName,
  safeMacPathTitle,
} = require('./installed-app-launchers');
const { iconGlyph, macIconSvg, renderMacIconPngs } = require('./installed-app-icon');

test('AI icon motifs render as bounded SVG and distinct PNG bytes', () => {
  const letters = { background: '#112233', accent: '#ffffff', glyph: 'WT', symbol: 'letters' };
  const chart = { background: '#112233', accent: '#aabbcc', glyph: 'WT', symbol: 'chart' };
  assert.match(iconSvg(chart), /<path d="M96 408V288/);
  assert.doesNotMatch(iconSvg(chart), /<script|foreignObject|xlink:href/i);
  assert.match(iconSvg(letters), />WT<\/text>/);
  const lettersPng = pngBytes(null, letters, 64);
  const chartPng = pngBytes(null, chart, 64);
  assert.deepEqual([...chartPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.notDeepEqual(chartPng, lettersPng);
});

test('macOS launcher paths normalize Vietnamese titles before nested signing', () => {
  assert.equal(safeMacPathTitle('Ghi chú AI'), 'Ghi chu\u0301 AI');
  assert.equal(safeMacPathTitle('Ghi chu\u0301 AI'), 'Ghi chu\u0301 AI');
});

test('macOS launcher helper names use the same Unicode normalization as their bundle', () => {
  assert.equal(safeMacBundleName('Ghi chú AI'), 'Ghi chu\u0301 AI');
  assert.equal(safeMacBundleName('Ghi chu\u0301 AI'), 'Ghi chu\u0301 AI');
  assert.equal(safeMacBundleName('日本語'), '日本語');
});

test('macOS app registration requires LaunchServices and reports Spotlight identity readback', async () => {
  const bundle = '/Users/test/Applications/Cortex Apps/Fixture.app';
  const bundleId = 'com.local.cortex.installed-app.fixture';
  const calls = [];
  const result = await registerMacApplicationBundle(bundle, bundleId, async (command, args) => {
    calls.push({ command, args });
    return { stdout: command === '/usr/bin/mdls' ? `${bundleId}\n` : '', stderr: '' };
  });
  assert(calls.some(({ command, args }) => command.endsWith('/lsregister') && args[0] === '-f' && args[1] === bundle));
  assert(calls.some(({ command, args }) => command === '/usr/bin/mdimport' && args[0] === '-i' && args[1] === bundle));
  assert(calls.some(({ command, args }) => command === '/usr/bin/mdls' && args.at(-1) === bundle));
  assert.deepEqual(result, { launchServicesRegistered: true, spotlightIndexed: true });
});

test('Spotlight import failure is non-fatal after LaunchServices registration', async () => {
  const bundle = '/Users/test/Applications/Cortex Apps/Fixture.app';
  const calls = [];
  const result = await registerMacApplicationBundle(bundle, 'com.local.cortex.fixture', async (command, args) => {
    calls.push({ command, args });
    if (command === '/usr/bin/mdimport') throw new Error('Spotlight disabled');
    return { stdout: '', stderr: '' };
  });
  assert(calls.some(({ command }) => command.endsWith('/lsregister')));
  assert.deepEqual(result, { launchServicesRegistered: true, spotlightIndexed: false });
});

test('initials keep accented letters, in either Unicode form', () => {
  assert.equal(iconGlyph({ glyph: 'É Thé' }), 'ÉT');
  assert.equal(iconGlyph({ glyph: 'EA\u0300' }), 'EÀ');
  assert.match(macIconSvg({ background: '#112233', accent: '#ffee00', glyph: 'ÉÀ', symbol: 'letters' }), />ÉÀ<\/text>/);
});

test('macOS renders every requested icon size with one deterministic result', { skip: process.platform !== 'darwin' }, async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-icon-'));
  const icon = { background: '#3b2d8f', accent: '#ffd54a', glyph: 'ÉÀ', symbol: 'letters' };
  const render = (name, value) => renderMacIconPngs(value, [{ file: path.join(dir, name), size: 128 }])
    .then(() => fs.readFileSync(path.join(dir, name)));
  try {
    const first = await render('a.png', icon);
    assert.equal(first.readUInt32BE(16), 128);
    assert.deepEqual(await render('b.png', icon), first);
    assert.notDeepEqual(await render('c.png', { ...icon, glyph: 'DA' }), first);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
