// The one release flow Cortex Builder runs for every kind of product. Cortex
// and mini apps share the same five steps; only how each step gets its work
// done differs (Cortex clones its source, a mini app generates it).

import type { BuilderKind } from './useBuilderKind';

export type BuilderFlowStepKey = 'connect' | 'source' | 'sync' | 'release' | 'publish';

export interface BuilderFlowStep {
  /** 1-based position, also the number shown in the rail. */
  id: number;
  key: BuilderFlowStepKey;
}

export const BUILDER_FLOW: BuilderFlowStep[] = [
  { id: 1, key: 'connect' },
  { id: 2, key: 'source' },
  { id: 3, key: 'sync' },
  { id: 4, key: 'release' },
  { id: 5, key: 'publish' },
];

/** The Cortex target; the rail's Target picker also lists the mini apps. */
export const BUILDER_TARGET_ID = 'cortex';

/** A request to open Builder on a target, from the sidebar's Builder badge. `nonce` makes each click count. */
export type BuilderTargetRequest = ({ kind: 'cortex' } | { kind: 'miniapp'; slug: string; path?: string }) & { nonce: number };
