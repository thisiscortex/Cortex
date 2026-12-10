import fs from 'fs';
import path from 'path';

/**
 * node-pty loading for code that runs inside the Next server (dev and the
 * packaged standalone server). The Electron main process has its own loader in
 * electron/node-pty-assets.js.
 */

export function loadNodePty(): typeof import('node-pty') {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('node-pty');
}

export function ensureNodePtySpawnHelperExecutable(): void {
  if (process.platform === 'win32') return;

  // Next rewrites static require.resolve calls inside route bundles. Both the
  // dev server and packaged standalone server deliberately run with cwd at the
  // directory that owns node_modules, so resolve the external package there.
  const nodePtyRoot = unpackAsarPath(path.join(process.cwd(), 'node_modules', 'node-pty'));
  const nativeDirs = [
    path.join(nodePtyRoot, 'build', 'Release'),
    path.join(nodePtyRoot, 'build', 'Debug'),
    path.join(nodePtyRoot, 'prebuilds', `${process.platform}-${process.arch}`),
  ];
  const nativeDir = nativeDirs.find((candidate) => fs.existsSync(path.join(candidate, 'pty.node')));
  if (!nativeDir) {
    throw new Error(`node-pty has no native module for ${process.platform}-${process.arch}.`);
  }

  const helper = path.join(nativeDir, 'spawn-helper');
  let stat: fs.Stats;
  try {
    stat = fs.statSync(helper);
  } catch {
    throw new Error(`node-pty spawn-helper is missing for ${process.platform}-${process.arch}.`);
  }
  if (!stat.isFile()) {
    throw new Error(`node-pty spawn-helper is not a file: ${helper}`);
  }

  try {
    fs.accessSync(helper, fs.constants.X_OK);
  } catch {
    try {
      fs.chmodSync(helper, 0o755);
      fs.accessSync(helper, fs.constants.X_OK);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`node-pty spawn-helper is not executable: ${message}`);
    }
  }
}

function unpackAsarPath(value: string): string {
  return value
    .replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2')
    .replace(/([\\/])node_modules\.asar([\\/])/, '$1node_modules.asar.unpacked$2');
}
