// Cortex Builder's curated target registry. A BuilderTarget describes an app
// Builder can clone, develop, and release — compiled into Cortex, never read
// from a cloned repository or the remote App Store catalog: letting either of
// those name a build command or artifact would hand arbitrary code execution
// (with a GitHub token) to whatever compromised that surface.
//
// Cortex's own target lives in lib/cortex-develop-source.ts, next to the
// literals (upstream URL, workspace path, bundle identity) it's built from, so
// scripts/verify-cortex-builder-appstore.ts can keep grepping that file
// directly. This module only assembles the registry and the lookup helpers.

import { CORTEX_BUILDER_TARGET, isTargetWorkspace } from '../cortex-develop-source';
import { CALLBOT_BUILDER_TARGET } from './targets/callbot';
import type { BuilderTarget } from './target-types';

export const BUILDER_TARGETS: readonly BuilderTarget[] = [CORTEX_BUILDER_TARGET, CALLBOT_BUILDER_TARGET];

const TARGETS_BY_ID = new Map<string, BuilderTarget>(BUILDER_TARGETS.map((target) => [target.id, target]));

export function builderTarget(id: string): BuilderTarget | null {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id)) return null;
  return TARGETS_BY_ID.get(id) || null;
}

/** Throws for anything not an exact id in the compiled-in registry — a path,
 *  a URL, or an id someone tries to walk outside the map must never resolve. */
export function requireBuilderTarget(id: string): BuilderTarget {
  const target = builderTarget(id);
  if (!target) throw new Error(`Unknown Builder target "${id}"`);
  return target;
}

export function defaultBuilderTarget(): BuilderTarget {
  return CORTEX_BUILDER_TARGET;
}

/** Resolves a session cwd to the Builder target whose workspace it matches
 *  exactly (never a prefix match — a nested repo must not silently enable
 *  another target's Builder tools). */
export function targetForWorkspace(directory: string | null | undefined): BuilderTarget | null {
  if (typeof directory !== 'string' || directory.trim().length === 0) return null;
  for (const target of BUILDER_TARGETS) {
    if (isTargetWorkspace(target, directory)) return target;
  }
  return null;
}
