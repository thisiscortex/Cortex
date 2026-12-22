import path from 'node:path';

/**
 * Eval workers use Node's createRequire to load archive-only dependencies.
 * Resolve those modules from the standalone server working directory: in a
 * packaged Electron app argv[1] names app.asar/the executable and cannot see
 * the unpacked standalone node_modules tree.
 */
export function cuaDriverWorkerModuleAnchor(cwd = process.cwd()): string {
  return path.resolve(cwd, 'package.json');
}
