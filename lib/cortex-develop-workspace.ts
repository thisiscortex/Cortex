/**
 * Disk-only install evidence. Keep this module's imports light: the App Store
 * projection loads it with a synchronous require(), and anything that reaches
 * `ws` or `tar` becomes an async module in the Turbopack build, where require()
 * returns a Promise and every installed app reads as not installed.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ACTIVE_PRODUCT_ID } from './product/profile';

export const CORTEX_DEVELOP_ROOT = process.env.CORTEX_DEVELOP_ROOT
  || path.join(os.homedir(), 'CortexDev');
export const CORTEX_DEVELOP_WORKSPACE = process.env.CORTEX_DEVELOP_WORKSPACE
  || path.join(CORTEX_DEVELOP_ROOT, 'Cortex-AI');

/** Where the active product's Develop checkout lives, and how to override it. */
export const CORTEX_DEVELOP_WORKSPACE_SPEC = {
  root: CORTEX_DEVELOP_ROOT,
  directoryName: ACTIVE_PRODUCT_ID === 'w3i' ? 'W3I' : 'Cortex-AI',
  rootEnvVar: 'CORTEX_DEVELOP_ROOT',
  pathEnvVar: ACTIVE_PRODUCT_ID === 'w3i' ? 'W3I_DEVELOP_WORKSPACE' : 'CORTEX_DEVELOP_WORKSPACE',
};

export function isCheckout(directory: string): boolean {
  try {
    return fs.statSync(path.join(directory, '.git')).isDirectory()
      && (process.platform !== 'win32' || fs.statSync(path.join(directory, '.git', 'HEAD')).isFile());
  } catch {
    return false;
  }
}

export function cortexDevelopWorkspaceIfReady(): string | null {
  const spec = CORTEX_DEVELOP_WORKSPACE_SPEC;
  const workspace = process.env[spec.pathEnvVar]?.trim()
    || path.join(process.env[spec.rootEnvVar]?.trim() || spec.root, spec.directoryName);
  return isCheckout(workspace) ? workspace : null;
}
