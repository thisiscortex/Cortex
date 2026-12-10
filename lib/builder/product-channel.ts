// Lets an App Store product install from a user's own Builder-published build
// instead of Cortex's official one — opt-in, and only once every check below
// passes. A Builder target existing for a product must never by itself
// redirect where that product installs from; see setUseOwnBuild in store.ts.

import { builderState, targetRecord } from './store';
import { BUILDER_TARGETS } from './targets';
import type { BuilderTarget } from './target-types';

export interface BuilderPublishChannel {
  targetId: string;
  owner: string;
  repo: string;
  tag: string;
  installUrl: string;
  private: false;
}

/** Whether the user explicitly opted this product into their own Builder build,
 *  independent of whether that build is currently publishable. Callers use it
 *  to tell "not opted in" apart from "opted in but the channel is broken". */
export function ownBuildOptIn(
  productId: string,
  targets: readonly BuilderTarget[] = BUILDER_TARGETS,
): boolean {
  const target = targets.find((candidate) => candidate.productId === productId);
  return target ? targetRecord(target.id).useOwnBuild === true : false;
}

function tagPrefix(tag: string): string | null {
  const match = /^([a-z][a-z0-9-]*-v)\d+\.\d+\.\d+$/.exec(tag);
  return match ? match[1] : null;
}

/** `targets` is injectable for tests; production callers always get the
 *  compiled-in registry. */
export function builderPublishChannel(
  productId: string,
  targets: readonly BuilderTarget[] = BUILDER_TARGETS,
): BuilderPublishChannel | null {
  const target = targets.find((candidate) => candidate.productId === productId);
  if (!target) return null;

  const state = builderState();
  const record = targetRecord(target.id);
  if (record.useOwnBuild !== true) return null;

  const login = state.auth?.user?.login;
  if (!login) return null;

  const published = record.lastPublished;
  if (!published?.repo || !published.tag) return null;
  if (tagPrefix(published.tag) !== target.release.tagPrefix) return null;

  // The channel must be the distribution repository Builder is connected to
  // right now, not merely whatever the last publish happened to record —
  // ensureDistributionRepository() is the one place that keeps this object's
  // `private` flag current.
  const distRepo = record.distributionRepo;
  if (!distRepo || distRepo.fullName !== published.repo) return null;
  if (distRepo.private) return null;

  const [owner, repo] = distRepo.fullName.split('/');
  if (!owner || !repo || owner.toLowerCase() !== login.toLowerCase()) return null;

  return {
    targetId: target.id,
    owner,
    repo,
    tag: published.tag,
    installUrl: `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(published.tag)}/${target.release.install.assetName}`,
    private: false,
  };
}
