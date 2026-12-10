# Cortex Orbit artwork

Default Cortex desktop pet: pearl-white robot kitten, charcoal visor, mint eyes,
and the overlapping-circle Cortex chest emblem. Generated with the built-in
imagegen tool; no API/CLI fallback was used.

- `source.png`: selected generated RGBA source (1027 × 1532).
- `spritesheet.webp`: lossless, transparent v2 runtime atlas (1536 × 2288),
  8 columns × 11 rows, 192 × 208 cells.
- `preview.png`: first idle cell for artwork review.
- `pet.json`: bundled identity and atlas metadata.

The generated sheet's row spacing was normalized during packing. Source row
opaque bounds were [14,118], [137,241], [256,362], [384,496], [509,630],
[654,754], [771,885], [906,1015], [1036,1150], [1175,1299], [1340,1459].
Each row was cropped with 5px top/bottom padding; columns use rounded multiples
of 1027/8. Cells were uniformly resized to 1.45× source size, centered horizontally, then
placed at the shared y=200 baseline in each 192×208 runtime cell. Alpha was preserved;
no background removal was performed by the packer. Preview is the first cell.
Existing activity and clockwise 16-direction frame mapping is unchanged.

## Generation prompt

Use case: stylized-concept
Asset type: production transparent animated desktop pet sprite atlas for the Cortex AI desktop application.
Primary request: Create "Cortex Orbit", a beautiful, iconic tiny AI companion. Premium soft 3D toy render with a simple, instantly readable silhouette: rounded pearl-white robot kitten, short softly rounded cat ears, oversized rounded head, glossy deep charcoal face visor, two expressive luminous mint-green eyes, tiny rounded body, stubby feet and mitten hands, a short curved tail. Elegant and friendly, polished designer collectible rather than a busy game character. On the center of its chest, a clear glowing mint Cortex emblem consisting of TWO horizontally overlapping circular discs, with the overlap brighter green; no letters. Very sparse details. Consistent character design, proportions, lighting, scale, and camera across every cell. Soft studio lighting, subtle teal reflected light; no heavy outlines, no sticker border, no environment.
CRITICAL DELIVERABLE: a precisely registered SPRITESHEET, 8 equal columns by 11 equal rows, 88 cells, canvas aspect ratio 1536:2288. Prefer 1536 x 2288 pixels. Every cell has a 192:208 aspect ratio. Each character is fully contained in its own cell, horizontally centered, same baseline, same body scale, with at least 12% transparent margin on each side. No frame borders, no labels, no grid lines. Genuine TRANSPARENT RGBA background throughout all empty space, no checkerboard printed into image, no shadows outside each figure.
Rows top to bottom, columns left to right:
Row 1: 8-frame gentle idle loop, subtle breathing and blink, facing front.
Row 2: 8-frame walking right loop.
Row 3: 8-frame walking left loop.
Row 4: friendly success wave, 4-frame sequence repeated twice: arm down, lifting, waving, returning.
Row 5: 8-frame small joyful hop loop.
Row 6: 8-frame gently disappointed/error expression loop, seated, head dipping, never collapsing dramatically.
Row 7: 8-frame waiting/curious loop, front view, hand near cheek, tiny head tilt.
Row 8: 8-frame focused working loop, front view, small hands tapping together and alert eyes.
Row 9: 8-frame thoughtful review loop, hand near chin, contemplative eyes.
Row 10: 8 directional gaze poses with body mostly front-facing and head subtly following direction: up, up-slight-right, up-right, right-slight-up, right, right-slight-down, down-right, down-slight-right.
Row 11: remaining 8 directional gaze poses: down, down-slight-left, down-left, left-slight-down, left, left-slight-up, up-left, up-slight-left.
Keep all figures legible when scaled to only 120 pixels tall. The mint double-circle chest emblem must remain visible. No text, no watermark, no colored background, no props, no scarf, no leaves, no gold ornamentation.

## Refinement prompt

Edit target: the attached Cortex Orbit sprite atlas.
Keep the character design, pearl white robot kitten, black visor with mint eyes, tiny mint overlapping-double-disc logo on chest, all poses and 8-column 11-row arrangement.
Fix only production quality and registration: REMOVE EVERY speckled white/gray halo, ragged cutout fragment, glowing cloud, ground shadow, and stray pixel around the figures. Silhouettes must have smooth pristine antialiased edges with absolutely clean fully transparent space between them. No checkerboard pattern, no white matte, no background at all. It must be a genuinely transparent PNG.
Use an EXACT regular grid of 8 columns x 11 rows with no gutters or outer margins beyond the margin inside each cell. The center and baseline of each character must align within its equal-sized cell, leaving 12% clear space on each side. Output canvas aspect ratio 1536:2288. All rows evenly spaced, all figures same scale, no cropped ears or feet. Retain the expressive states and logo. This is an animated sprite sheet for a desktop pet, so alignment and perfectly clean transparency are essential.

## Final transparency prompt

Use case: background-extraction. Remove the checkerboard background from this sprite sheet. The checkerboard is currently baked into the pixels; replace it with actual alpha-channel transparency. Keep every robot kitten completely opaque and unchanged, including white shells, eyes, hands and mint chest logo. Keep all 88 figures, same positions, same scale and canvas dimensions. Precise clean edge matting. No added background, no gray squares, no white squares, no translucent body parts, no white fringe, no extra effects. Deliver a true RGBA PNG with a transparent background.
