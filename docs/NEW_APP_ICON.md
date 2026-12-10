# The store icon

Every app in the Store should ship one. It is the last step of
[`NEW_APP_PLAYBOOK.md`](NEW_APP_PLAYBOOK.md)'s checklist, it lives in
`thisiscortex` rather than in the app's own repo, and it is the one piece of an
app that no test can tell you is wrong.

Without it the card falls back to a lucide glyph on the accent tile every add-on
shares (`.appstore-card-icon.addon`), so a Store with five icon-less add-ons
shows five identical green tiles. The icon is how a user finds your app in a
list they are scanning, not reading.

## Where it lives

| | |
|---|---|
| File | `thisiscortex/public/assets/<app-id>.png` |
| Wired by | `logo_url` on that app's entry in `thisiscortex/data/listings.json` |
| Value | the absolute URL, e.g. `https://www.thisiscortex.com/assets/<app-id>.png` |

`listings.json` is unsigned data. Adding an icon needs **no registry re-sign and
no app version bump** — the package does not contain it, and
`data/appstore-registry.json` does not describe it.

Core accepts `logo_url` only when it is `http(s)://…` or root-relative
(`lib/appstore.ts` — a guard against odd schemes), and renders it in place of
the glyph. SVG works (`impeccable.svg`); PNG is what most apps use.

## What the tile does to your image

From `app/globals.css` and `components/appstore/AppStorePanel.tsx`:

- The tile is **40×40 with a 10px radius**. That is the only size it is ever
  seen at.
- With an icon it gets `.has-product-icon`: `background: #050706`,
  `overflow: hidden`, and the `<img>` becomes `width:100%; height:100%` with
  `border-radius: inherit`. So the image is **full-bleed** — it *is* the tile.
- `object-fit: contain`, so a non-square image is letterboxed and the tile's
  `#050706` shows through the gap.
- The tile is dark in both themes. There is no light-mode variant to design for.

Three consequences worth internalising:

1. **Transparency is wrong here**, even though it is right almost everywhere
   else. Paint `#050706` yourself; that is what the tile is, and matching it
   exactly means the seam is invisible.
2. **The radius clips.** Anything within ~10px of the edge of a 40px tile —
   about 64px on a 256px canvas — is at risk. Leave a real margin.
3. **Square, or it letterboxes.** Ship the exact canvas the tile expects.

## The spec

- **256×256 PNG**, square, opaque.
- **Base `#050706`**, edge to edge.
- **A white mark plus exactly one glowing accent part** in the app's own hue.
- **~15-20% margin** on all sides.
- **No text**, no wordmark, no lettering. At 40px it is illegible and reads as
  dirt on the tile.

Products bundled with Cortex (`CORE_APP_STORE_PRODUCTS` in `lib/appstore.ts`)
win over a remote listing, so their `logo_url` is never read. Their icons live
in this repo instead: `public/appstore-icons/<id>.png`, wired by the product's
`icon: '/appstore-icons/<id>.png'`, rendered by this repo's
`scripts/store-icons.mjs` — the same renderer and rules as the thisiscortex one.

Upstream products with a brand of their own (`voicebox-icon.png`,
`impeccable.svg`, `w3i-autohedge.png`) keep their logo instead.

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

## Making one

The icons are code, in `thisiscortex/scripts/store-icons.mjs`. The machines
here have no ImageMagick, no PIL, no cairosvg; the script renders SVG through
headless Chrome, which is already installed. Add an entry to `ICONS`:

```js
{
  file: "<app-id>.png", hue: "#FF9340", light: [128, 204], // light = accent centre
  white: `<rect x="40" y="48" width="176" height="28" rx="10" fill="W"/>`,
  accent: `<circle cx="128" cy="204" r="18" fill="A"/>`,
},
```

`fill`/`stroke` `"W"` becomes the lit white, `"A"` becomes the hue with bloom.
Then render just that icon:

```bash
node scripts/store-icons.mjs <app-id>
```

It writes `public/assets/<app-id>.png` and prints the path of a review sheet.

## Look at it at 40px before you ship it

This is the step people skip, and it is the only one that can tell you the
design failed. The 256px version always looks fine.

Open the review sheet the script printed: it shows the icon on a mock Store
card at the real 40px tile, next to the previous version. If the marks merge,
thicken and separate them. If it reads as a blob, the shape was too solid. If
the accent is lost, it is too small to carry the light — make it bigger.

## Ship it

```bash
# in thisiscortex, after node scripts/store-icons.mjs <app-id>:
# add "logo_url": "https://www.thisiscortex.com/assets/<app-id>.png" to the
# app's entry in data/listings.json, next to its tagline
npm run verify:appstore-registry && npm run build
```

Commit both files together, push, then read the **live** endpoints rather than
assuming propagation:

```bash
curl -s https://www.thisiscortex.com/api/listings | grep <app-id>.png
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
  https://www.thisiscortex.com/assets/<app-id>.png
```

Then open the Store in `bun run electron:dev` and look at the card. A 404 on the
asset renders as an empty dark tile — which looks deliberate, and is the reason
to check with your eyes rather than with the JSON alone.

## Mistakes that look fine until they aren't

- **A transparent PNG.** Fine in a preview on white; on the tile the mark floats
  on whatever is behind it.
- **Artwork to the edge.** The 10px radius takes the corners off.
- **A screenshot, a logo with text, or a colour illustration.** All three read as
  noise at 40px.
- **A hand-made PNG outside the script.** It drifts from the set's light, bloom
  and margins; the next person cannot tweak it either.
- **The file in the app's own repo.** It belongs in `thisiscortex/public/assets/`
  — the app package is downloaded and verified, and putting the icon there just
  makes the archive bigger without putting the image anywhere the Store looks.
- **A different icon per release.** Users find the card by its tile. Change it
  only deliberately.
