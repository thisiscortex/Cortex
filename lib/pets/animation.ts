import type { PetActivity } from './types';

export const PET_ATLAS = {
  spriteVersionNumber: 2 as const,
  width: 1536,
  height: 2288,
  cellWidth: 192,
  cellHeight: 208,
  columns: 8,
  rows: 11,
};

export interface PetFrame {
  row: number;
  column: number;
  durationMs: number;
}

const row = (rowIndex: number, count: number, durationMs: number, lastDurationMs = durationMs): PetFrame[] => (
  Array.from({ length: count }, (_, column) => ({
    row: rowIndex,
    column,
    durationMs: column === count - 1 ? lastDurationMs : durationMs,
  }))
);

const IDLE_FRAMES: PetFrame[] = [
  { row: 0, column: 0, durationMs: 280 },
  { row: 0, column: 1, durationMs: 110 },
  { row: 0, column: 2, durationMs: 110 },
  { row: 0, column: 3, durationMs: 140 },
  { row: 0, column: 4, durationMs: 140 },
  { row: 0, column: 5, durationMs: 320 },
];

export const PET_ACTIVITY_FRAMES: Record<PetActivity, PetFrame[]> = {
  idle: IDLE_FRAMES,
  running: row(7, 6, 120, 220),
  review: row(8, 6, 150, 280),
  waiting: row(6, 6, 150, 260),
  success: row(3, 4, 140, 280),
  failed: row(5, 8, 140, 240),
};

export function petFrameBackgroundPosition(frame: Pick<PetFrame, 'row' | 'column'>): string {
  const x = frame.column / (PET_ATLAS.columns - 1) * 100;
  const y = frame.row / (PET_ATLAS.rows - 1) * 100;
  return `${x}% ${y}%`;
}

/**
 * Maps a cursor point in pet-window coordinates to the fixed clockwise v2
 * look rows. 000 is up; 090 is screen-right. A small center deadzone returns
 * null so the ordinary idle loop remains visible when the pointer overlaps
 * the pet's face.
 */
export function petLookFrame(
  width: number,
  height: number,
  point: { x: number; y: number },
  deadzonePx = 18,
): PetFrame | null {
  const dx = point.x - width / 2;
  const dy = point.y - height / 2;
  if (Math.hypot(dx, dy) <= deadzonePx) return null;
  const degrees = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
  const directionIndex = Math.round(degrees / 22.5) % 16;
  return {
    row: 9 + Math.floor(directionIndex / 8),
    column: directionIndex % 8,
    durationMs: 0,
  };
}
