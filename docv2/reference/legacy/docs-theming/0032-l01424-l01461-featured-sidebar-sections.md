## Featured sidebar sections

The collapsible Auto-reply and Cortex Reflex sections use the same lit-card
treatment as the W3I product launchers: a 22px store-style icon from
`scripts/store-icons.mjs` (`messenger-autoreply`, `cortex-reflex`), plus a border
and corner glow tinted by `--section-rgb`. The header is a single line — name,
then a status dot and short label that truncates before the name does, with
`data-active="true"` on `.control-state` turning the dot and label green. `components/sidebar-section/` owns
the CSS and the `featuredSection(hex)` / `SectionFeatureIcon` helpers; the
section still uses `.control-section` for layout and container queries.

YouTube Brain source entry uses the co-located `YoutubeSourcePane` and
`useYoutubeSource` state helper. Its seed card/scope buttons use existing semantic
surface/accent tokens; a responsive source-action row wraps at narrow widths.
Original seed and twenty-source limit remain visible and keyboard accessible.
No global theme tokens or animations were added.

YouTube build progress uses the feature-owned `BrainBuildProgress` and
`BrainBuildPopup` with co-located CSS, semantic surface/accent tokens and native
progressbar labels. Unmeasured stages are indeterminate; reduced motion disables
the moving fill. The compact popup follows updater placement conventions, avoids
the updater and native views, and uses native occlusion as a visible fallback.
Manager progress lives in a bounded fixed dock above the Build footer, outside
the library scroll. Progress children retain full-width grid layout; legacy
operation-row flex styles must not override the progress track.

Brain Editor uses `components/perspectives/editor/brain-editor.module.css`.
Its file navigation and content pane stack in a narrow window; text controls use
inherited font settings and existing foreground/surface/border/accent tokens.
Markdown preview uses the existing safe renderer. Dirty/conflict/rebuild budget
states are inline and labelled; no global tokens, fonts or animations are added.

Brain Manager keeps a 1080px maximum dialog width bounded by the font-scaled
viewport; only its library/name column is capped at 280px. It uses icon-only
editor/clone actions with descriptive
aria-labels and tooltips. Brain names retain space before controls wrap; narrow
layouts stack according to the dialog's actual available width.

