/*
 * Ported from CopilotKit/openbot, commit 6826e11afd52f03c30af2d873203792acad95f63 (MIT).
 * Upstream path: app/src/components/computer/take-the-wheel.ts
 *
 * Kept as close to the original as the move allows: only import paths change,
 * so a diff against upstream stays readable when the pin is bumped.
 */
/**
 * Screenshot-to-page coordinate conversion.
 *
 * Geometry only. Talking to a computer moved to `lib/computers/control.ts`; this stayed because it is
 * about the image on screen rather than about the machine behind it.
 */

/**
 * Convert display coordinates on a scaled screenshot into browser viewport coordinates.
 */
export function pageCoordinates(
  image: { naturalWidth: number; naturalHeight: number },
  rect: { left: number; top: number; width: number; height: number },
  event: { clientX: number; clientY: number },
): { x: number; y: number } | null {
  if (!rect.width || !rect.height) return null;
  if (!image.naturalWidth || !image.naturalHeight) return null;

  const withinX = event.clientX - rect.left;
  const withinY = event.clientY - rect.top;

  return {
    x: Math.round((withinX / rect.width) * image.naturalWidth),
    y: Math.round((withinY / rect.height) * image.naturalHeight),
  };
}
