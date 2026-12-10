import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Resolve the repository root from this module's file URL on every host OS. */
export function releasePreflightRoot(moduleUrl) {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..');
}
