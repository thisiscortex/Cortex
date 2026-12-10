import fs from 'fs';
import { resolveInside } from '../fs';
import { appPaths } from '../paths';
import { installLogFile } from '../../install-log';
import { summarizeCommandFailure } from './command-failure';
import { EngineError, type RunCommand } from './types';

/**
 * Run an app's `cortex/adapter.mjs`.
 *
 * The escape hatch for work no declarative schema should try to express.
 * GitNexus rewrites a minified third-party web bundle on disk; no `install:`
 * grammar is going to describe that honestly, and inventing fields for it would
 * only move one product's oddity into everybody's contract.
 *
 * Three things make the hatch narrow enough to be safe. It lives in the APP's
 * repository, so bespoke work stays out of core. It runs as a CHILD PROCESS, so
 * it can never reach into the Next.js runtime or the host bridge's memory. And
 * it gets the same environment the stack gets and nothing else — notably not
 * the host token, which would turn an install step into an app with
 * permissions.
 */
export async function runAdapter(
  appId: string,
  adapterPath: string,
  env: Record<string, string>,
  run: RunCommand,
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void,
): Promise<void> {
  const paths = appPaths(appId);
  const resolved = resolveInside(paths.current, adapterPath);
  if (!fs.existsSync(resolved)) {
    throw new EngineError(
      `The app declares the adapter "${adapterPath}" but does not ship it.`,
      'adapter_missing',
    );
  }

  const result = await run('node', [resolved], { cwd: paths.current, env, onOutput });
  if (result.code !== 0) {
    throw new EngineError(
      `The app's install adapter failed: ${summarizeCommandFailure(result, { logPath: installLogFile(appId) })}`,
      'adapter_failed',
    );
  }
}
