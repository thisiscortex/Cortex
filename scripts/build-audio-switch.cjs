'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// The small Swift tools Call Assistant ships.
function buildSwiftTool(folder, name, { output, arch = process.arch } = {}) {
  if (process.platform !== 'darwin') return null;
  if (!['arm64', 'x64', 'universal'].includes(arch)) throw new Error(`Unsupported ${name} architecture.`);
  const root = path.resolve(__dirname, '..');
  const source = path.join(root, 'native', folder, 'main.swift');
  const destination = output || path.join(root, 'native', folder, 'build', name);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const arches = arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'x64' ? 'x86_64' : arch];
  const staged = arches.map(value => `${destination}.${value}.${process.pid}.tmp`);
  try {
    // swiftc takes one target at a time, so a universal build is joined by lipo.
    arches.forEach((value, index) => execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'swiftc', '-O',
      '-target', `${value}-apple-macos12.0`, source, '-o', staged[index]], { stdio: 'inherit' }));
    if (staged.length === 1) fs.renameSync(staged[0], destination);
    else execFileSync('/usr/bin/lipo', ['-create', ...staged, '-output', destination], { stdio: 'inherit' });
    fs.chmodSync(destination, 0o755);
  } finally { staged.forEach(file => fs.rmSync(file, { force: true })); }
  return destination;
}
const buildAudioSwitch = (options) => buildSwiftTool('macos-audio-switch', 'cortex-audio-switch', options);
const buildBannerText = (options) => buildSwiftTool('macos-banner-text', 'cortex-banner-text', options);
const buildCallUiProbe = (options) => buildSwiftTool('macos-call-ui-probe', 'cortex-call-ui-probe', options);
if (require.main === module) [buildAudioSwitch(), buildBannerText(), buildCallUiProbe()].forEach((file) => console.log(file));
module.exports = { buildAudioSwitch, buildBannerText, buildCallUiProbe };
