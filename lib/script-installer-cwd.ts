import fs from 'fs';

/**
 * A script-installer operation runs `bash -lc ...` inside the product's own
 * directory. When that directory was never created (the product was never
 * installed, or a previous uninstall removed it) `spawn` fails with the
 * misleading `spawn bash ENOENT`: the missing thing is the cwd, not bash.
 *
 * Teardown of something that is not there is a successful no-op; any other
 * operation gets the directory created so it can start.
 */
export function isTeardownOperation(op: string): boolean {
  return op === 'uninstall' || op.endsWith('-down');
}

export function isDirectory(dir: string): boolean {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

export type ScriptCwdPlan = 'ready' | 'noop-not-installed';

export function prepareScriptCwd(op: string, dir: string): ScriptCwdPlan {
  if (isDirectory(dir)) return 'ready';
  if (isTeardownOperation(op)) return 'noop-not-installed';
  fs.mkdirSync(dir, { recursive: true });
  return 'ready';
}
