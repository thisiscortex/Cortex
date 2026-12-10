import fs from 'fs';
import type { BundledInstall } from '../manifest';
import { resolveInside } from '../fs';
import { appPaths } from '../paths';
import { EngineError } from './types';

/**
 * Verify a self-contained runtime copied from the signed package archive.
 * Staging already refused symlinks; this strategy adds the app-authored shape
 * check before any declared service is started.
 */
export function verifyBundledInstall(appId: string, bundled: BundledInstall): void {
  if (bundled.expectedInstalledPaths.length === 0) {
    throw new EngineError('The bundled install declares no runtime paths.', 'bundled_expected_paths_empty');
  }
  const current = appPaths(appId).current;
  for (const relative of bundled.expectedInstalledPaths) {
    const target = resolveInside(current, relative);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(target);
    } catch {
      throw new EngineError(
        `The bundled package did not install "${relative}".`,
        'bundled_expected_path_missing',
      );
    }
    if (!stat.isFile() && !stat.isDirectory()) {
      throw new EngineError(
        `The bundled runtime path "${relative}" is not a regular file or directory.`,
        'bundled_expected_path_invalid',
      );
    }
  }
}
