## The house style: one light per icon

Every icon tells one idea, and the accent is **the moment that idea happens**:
the drop leaving the funnel (`marketing-skills`), the play button inside the
speech bubble (`video-use`, edit video by talking), the one short picked out of
the long cut (`openshorts`), the stiff line turning into a hand-drawn wave
(`humanizer`), the block squeezed between two chevrons (`caveman`), the live dot
on the document (`officecli`).

That accent is also the light source. It blooms, it lights the tile around it
in its hue, and it tints the white geometry nearest to it. That is what makes
the set read as lit objects rather than flat clip-art, and it is all done by
`scripts/store-icons.mjs` — you only choose the geometry, the hue and where the
light sits.

Rules that keep the set coherent:

- **One accent per icon.** Two lights and nothing reads as the point.
- **Its own hue.** Each app gets a distinct hue so neighbours in the list do not
  blur together; check the hues already used in `ICONS` before picking one.
- **White is the structure, the accent is the story.** Draw the noun in white,
  and make the smallest meaningful part the accent — not the whole mark.
- **Separated parts, not solid silhouettes.** Bars, dots, rings and gaps keep
  their structure at 40px; a solid blob does not.
- **Cut, don't overlap.** Where the accent crosses white (`no-ai-slop`,
  `officecli`), paint a `#050706` gap under it so the two stay separate at 40px.

