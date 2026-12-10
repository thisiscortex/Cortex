### Inline visualization frames

`components/visualize/visualize.module.css` owns responsive frame layout and
hover controls. Regular frames fit the message column; wide mode is bounded to
1024 px and the available viewport. The frame receives light/dark updates and
reports height clamped to 120–1600 px. The installed visualize kit supplies its
own semantic tokens; the Cortex-owned fallback supplies matching background,
foreground, card, muted, primary, border and six series variables. Frames remain
unframed and transparent, with an accessible title and streaming status skeleton.

The frame toolbar may also contain the Install as app action. Its dialog and
Settings panel are owned by `components/installed-apps/installed-apps.module.css`:
they consume the existing surface/text/line/accent/danger tokens, participate
in native-view occlusion, keep visible focus rings and stack rows below 760 px.
The generated app icon uses a user-selected or AI-designed background/accent,
one bounded motif and fallback glyph. The preview and native PNG/ICNS/ICO
renderers consume the same descriptor; model-authored SVG/CSS is never used and
the colors are app data, not new theme tokens. Artifact windows render their
own snapshotted HTML and do not inherit Cortex theme variables. Their native
creation background remains fixed dark until the page paints; app authors own
any light/dark behavior inside the snapshot.

