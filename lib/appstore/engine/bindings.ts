import { gitFetchSource } from './sources';
import { runCommand } from './run-command';
import type { EngineBindings } from './types';

/**
 * The bindings a route hands the engine.
 *
 * Routes reach the engine through this rather than importing `runCommand`
 * directly, so a test of the ROUTE can exercise its guards, its status codes
 * and its concurrency without spawning docker on the machine running the test.
 * Without the seam, asserting "an install starts" would leave a real image
 * build running behind it.
 */

const PRODUCTION: EngineBindings = {
  run: runCommand,
  fetchSource: gitFetchSource,
};

let active: EngineBindings = PRODUCTION;

export function getEngineBindings(): EngineBindings {
  return active;
}

/** Test seam. Pass nothing to restore the production bindings. */
export function __setEngineBindingsForTest(bindings?: EngineBindings): void {
  active = bindings ?? PRODUCTION;
}
