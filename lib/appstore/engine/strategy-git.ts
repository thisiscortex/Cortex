import fs from 'fs';
import type { AppSource } from '../manifest';
import { resolveInside } from '../fs';
import { appPaths } from '../paths';
import { EngineError } from './types';

/**
 * The git-pin strategy: the app's runtime IS a pinned checkout.
 *
 * There is deliberately no fetching here. `install.sources` is orthogonal to
 * the strategy — a compose app pins its upstream the same way — so `installApp`
 * already fetched every source through `bindings.fetchSource` two phases
 * earlier, and `gitFetchSource` already proved the checkout landed on the
 * pinned SHA rather than trusting the fetch. Repeating any of that here would
 * mean two places deciding what "pinned" means.
 *
 * What is left is the check that phase cannot make: that the strategy the
 * manifest chose actually produced something. A `sources[]` entry whose
 * repository contains nothing, or whose `into` was fetched into a directory
 * that ends up empty, is an install that "succeeded" into a void — and the
 * failure would surface much later as a service that will not start, with
 * nothing pointing back at the pin.
 *
 * Dependency installation (`npm ci`, `pip install`, a compile) is NOT done
 * here, and no manifest field describes it. A checkout that needs a build step
 * declares `install.adapter`, which runs right after this in a child process
 * with the stack environment. Adding a declarative `install.build: {cmd,args}`
 * would put an arbitrary command runner into the install contract for every
 * app; the adapter hatch already covers it, and it is reviewed as an adapter.
 */
export function verifyGitPinCheckout(appId: string, sources: readonly AppSource[]): void {
  if (sources.length === 0) {
    // Unreachable through a validated manifest, which refuses `git-pin` with no
    // sources. Kept because this function is also the contract for anything
    // that builds a manifest object directly.
    throw new EngineError(
      'A "git-pin" install declares no sources, so there is nothing to install.',
      'strategy_incomplete',
    );
  }

  const current = appPaths(appId).current;
  for (const source of sources) {
    const destination = resolveInside(current, source.into);
    let entries: string[];
    try {
      entries = fs.readdirSync(destination);
    } catch {
      throw new EngineError(
        `The pinned checkout of ${source.repo} was not written to "${source.into}".`,
        'git_pin_checkout_missing',
      );
    }
    // `.git` alone is an initialised repository with no tree — what a fetch that
    // resolved but checked nothing out leaves behind.
    if (entries.filter((entry) => entry !== '.git').length === 0) {
      throw new EngineError(
        `The pinned checkout of ${source.repo} at ${source.commit.slice(0, 12)} is empty.`,
        'git_pin_checkout_empty',
      );
    }
  }
}
