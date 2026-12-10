## Integrated macOS toolbar

The session header exposes one token-based **Session tools** trigger instead of
a row of quick-action icons. Its existing mounted overflow panel groups primary
tools and secondary actions, clamps to narrow windows, scrolls internally and
expands nested details/dialogs inside the panel. Passive program/goal status stays
in the header. The trigger, panel and nested controls remain inside the existing
`no-drag` boundary, use native Tab order and visible focus, restore trigger focus
on Escape, inherit every font scale and remove child motion under reduced
motion.

The primary macOS workspace removes the separate native title strip. Its
`data-cortex-titlebar="integrated-macos"` marker comes from the preload's explicit
main-window launch argument, never user-agent detection. The root
`WindowChrome` client component reapplies it in a layout effect after hydration:
Next can replace the pre-paint HTML attributes while hydrating, so the inline
appearance script alone is insufficient. `app/globals.css`
places sidebar tools beside native traffic lights, hides the duplicate sidebar
brand, and aligns the workspace chat header to a minimum 52px row. Native safe
insets divide by `--font-scale`; with the sidebar hidden the chat header owns
that inset instead. Non-workspace routes reserve a matching draggable top strip.
Buttons, menus and action groups use `no-drag`; full-height overlays that cover
the header, such as the sub-agent drawer, declare `no-drag` themselves; the App
Store overlay instead pads its frame below the toolbar row. Existing surface tokens cover
both themes; no motion is added. Web, Windows/Linux and auxiliary windows keep
their existing layout.

