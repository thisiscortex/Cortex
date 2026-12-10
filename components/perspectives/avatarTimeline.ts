import type { PerspectiveManifest } from '@/lib/perspectives/types';

export interface PerspectiveTimelineEntry {
  selectedAt: number;
  perspective: PerspectiveManifest | null;
}

export function perspectiveAtTurn(
  timeline: PerspectiveTimelineEntry[],
  turnStartedAt: string | number,
): PerspectiveManifest | null {
  const timestamp = typeof turnStartedAt === 'number' ? turnStartedAt : Date.parse(turnStartedAt);
  if (!Number.isFinite(timestamp)) return null;
  let selected: PerspectiveManifest | null = null;
  for (const event of timeline) {
    if (event.selectedAt > timestamp) break;
    selected = event.perspective;
  }
  return selected;
}
