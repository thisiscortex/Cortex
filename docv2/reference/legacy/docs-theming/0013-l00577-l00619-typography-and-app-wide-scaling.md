## Typography and app-wide scaling

The body font stack is:

```css
-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif
```

Most of the existing UI uses pixel sizes. App-wide accessibility scaling is
therefore implemented with Chromium `zoom`, not root `font-size`.

`lib/settings.ts` defines the server-side allowed values:

```text
1.00 | 1.08 (default) | 1.30
```

`app/layout.tsx` applies the persisted value to `--font-scale` during server
render. `SessionsApp.tsx` mirrors the option list for the About UI and writes
changes through `/api/settings`. `body` pre-divides its width/height by the
scale, then applies `zoom`, preventing the scaled `100vh` layout from being
clipped. Any full-height page inside the zoomed body (the standalone About
window's `.about-page`) must use `calc(100vh / var(--font-scale, 1))`, not a bare
`100vh`, or its bottom is clipped and unreachable (body is `overflow: hidden`). The main chat's 360px readability floor is capped by its available
logical flex width, so a 360px physical window at 1.30× does not expand into a
450px horizontal overflow.

When changing the options, update all of:

1. `FONT_SCALE_OPTIONS` and default/normalization in `lib/settings.ts`;
2. the mirrored labels/options in `SessionsApp.tsx`;
3. this document; and
4. layout verification at every scale.

Avoid applying a second zoom/transform to full-screen overlays or native-view
bounds without checking coordinates. Browser dock bounds are reported from the
scaled DOM and consumed by Electron.

The Internal Browser's native pinch zoom is separate from the workspace font
scale and does not add renderer controls or consume dock toolbar width. It
changes only the page `WebContentsView`; moving that same view into a detached
window preserves the gesture without a second UI surface.

