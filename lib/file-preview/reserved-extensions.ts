/**
 * Extensions the transcript already renders itself, which no app may claim.
 *
 * Two modules decide whether a path gets a file-preview chip: the manifest
 * validator, which refuses the claim at install time, and `components/format.tsx`,
 * which refuses the chip at render time. They must agree, so the set lives
 * here, in exactly one place.
 *
 * **No Node built-ins in this file.** `components/format.tsx` is a client
 * component and `lib/appstore/manifest.ts` imports `./fs`, so neither can
 * import the other; this module is what they share instead.
 *
 * The members are the ones core owns today: `.html`/`.htm` belong to the HTML
 * preview window (`electron/html-preview-main.js`), and the image and video
 * extensions are rendered inline from `/api/local-file`. An app claiming one
 * of these would either be shadowed silently or would shadow a core feature —
 * both worse than refusing the manifest.
 */
export const RESERVED_PREVIEW_EXTENSIONS: readonly string[] = [
  '.html',
  '.htm',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.heic',
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
];

const RESERVED = new Set(RESERVED_PREVIEW_EXTENSIONS);

/** `candidate` is compared lowercased; callers need not normalise first. */
export function isReservedPreviewExtension(candidate: string): boolean {
  return RESERVED.has(candidate.toLowerCase());
}
