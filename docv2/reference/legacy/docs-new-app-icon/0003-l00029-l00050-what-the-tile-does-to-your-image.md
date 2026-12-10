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

