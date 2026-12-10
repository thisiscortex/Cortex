/*
 * Ported from CopilotKit/openbot, commit 6826e11afd52f03c30af2d873203792acad95f63 (MIT).
 * Upstream paths: app/src/components/agents/abstract-avatar.tsx and
 * app/src/components/agents/agent-card.tsx.
 *
 * `boring-avatars` is the same package at the same major upstream uses, so a
 * bot drawn here and a coworker drawn in OpenBot's own app come out of the same
 * generator. A hand-rolled gradient stood here before and was fine on its own
 * terms; it simply was not the same picture, and the two screens sit side by
 * side in one window.
 */
'use client';

import Avatar from 'boring-avatars';

/**
 * The disc beside a name in the roster.
 *
 * `role="img"` with the name on the wrapper, and the generated SVG hidden
 * underneath: the drawing carries its own role, so without this a screen reader
 * announces the bot twice.
 */
export function AbstractAvatar({
  name,
  seed,
  size = 40,
}: {
  name: string;
  seed: string;
  size?: number;
}) {
  return (
    <span
      aria-label={name}
      className="inline-flex shrink-0 overflow-hidden rounded-full"
      role="img"
      style={{ height: size, width: size }}
    >
      <span aria-hidden="true" className="contents">
        <Avatar name={seed} size={size} />
      </span>
    </span>
  );
}

/**
 * The card face in the gallery.
 *
 * Upstream's proportions exactly: a 144×180 tile, one avatar drawn far larger
 * than the tile and centred so only its middle shows, and a scrim over it so
 * the name stays readable whatever colours the generator picked.
 */
export function AbstractCardArt({ seed }: { seed: string }) {
  return (
    <>
      <div className="-translate-x-1/2 -translate-y-1/2 absolute top-1/2 left-1/2">
        <Avatar name={seed} size={250} />
      </div>
      <div className="absolute top-0 left-0 h-full w-full bg-background/50" />
    </>
  );
}
