## 26. Appearance, accessibility, and layout

Cortex ships dark-default and opt-in light themes, a green primary accent,
semantic status colors, and provider brand accents. Theme preference is local
to the renderer and applied before first paint. Three app-wide font scales are
persisted server-side and implemented using layout-aware Chromium zoom.

Responsive rules cover narrow modals/panels/charts, and motion-heavy effects
honor `prefers-reduced-motion`. See `THEMING.md` for the contract.

