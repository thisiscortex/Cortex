# Theme, accessibility and layout

Theme tokens, font scale, reduced motion, responsive layout and special native/
canvas/xterm/WebGL consumers must remain consistent across dark/light modes and
surfaces. Feature CSS belongs beside focused components; global tokens/layout
stay in the root theme owner.

Owners: `app/globals.css`, `app/layout.tsx`, theme state, co-located component
modules and special renderer color adapters.

Verify: both themes, all font scales, reduced motion, keyboard/focus/accessibility
and narrow-window layouts in real UI. Typecheck/build for structural changes.
