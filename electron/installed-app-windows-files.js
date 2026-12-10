'use strict';

const { diskFs: fs } = require('./installed-app-filesystem');
const os = require('node:os');
const path = require('node:path');

function invalid(message) { throw new Error(`Windows native app: ${message}`); }

function verifyExecutable(file, architecture) {
  if (architecture !== 'x64') invalid('only Windows x64 is supported.');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size < 256) invalid('executable is unavailable.');
  const fd = fs.openSync(file, 'r');
  try {
    const dos = Buffer.alloc(64);
    fs.readSync(fd, dos, 0, dos.length, 0);
    const offset = dos.readUInt32LE(60);
    if (dos.readUInt16LE(0) !== 0x5a4d || offset < 64 || offset > stat.size - 26) invalid('invalid PE header.');
    const pe = Buffer.alloc(26);
    fs.readSync(fd, pe, 0, pe.length, offset);
    if (pe.readUInt32LE(0) !== 0x4550 || pe.readUInt16LE(4) !== 0x8664 || pe.readUInt16LE(24) !== 0x20b) invalid('executable is not Windows x64.');
  } finally { fs.closeSync(fd); }
}

// Electron's verified Windows ZIP contains regular files. Never follow a
// junction from a runtime or artifact into unrelated data while copying it.
function copyWindowsTree(source, destination) {
  let files = 0; let bytes = 0;
  const copy = (from, to) => {
    const stat = fs.lstatSync(from);
    if (stat.isSymbolicLink()) invalid('runtime or artifact contains a link.');
    if (stat.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      for (const name of fs.readdirSync(from)) copy(path.join(from, name), path.join(to, name));
    } else {
      if (!stat.isFile() || ++files > 100_000 || (bytes += stat.size) > 2 * 1024 ** 3) invalid('runtime or artifact exceeds its bound.');
      fs.copyFileSync(from, to);
    }
  };
  copy(source, destination);
}

async function withShortBuildPath(plan, action) {
  const capsule = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cortex-miniapp-build-'));
  const alias = path.join(capsule, 'w');
  try {
    fs.symlinkSync(plan.sourceRoot, alias, 'junction');
    if (fs.realpathSync.native(alias) !== fs.realpathSync.native(plan.sourceRoot)) invalid('build alias target changed.');
    return await action({ ...plan, sourceRoot: alias });
  } finally {
    const stat = fs.lstatSync(alias, { throwIfNoEntry: false });
    if (stat) {
      if (!stat.isSymbolicLink()) invalid('build alias changed.');
      fs.unlinkSync(alias);
    }
    fs.rmdirSync(capsule);
  }
}

module.exports = { copyWindowsTree, verifyExecutable, withShortBuildPath };
