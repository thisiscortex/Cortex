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
