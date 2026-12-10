## Desktop pet transparent window

`?cortexWindow=pet` is marked by the same pre-paint script as the Chat HUD, but
uses the separately scoped `html[data-cortex-window="pet"]` rules. Root/body
remain transparent and overflow-hidden; the one sprite surface fills the native
window when idle, uses the v2 atlas at `background-size: 800% 1100%`, and
preserves the 192:208 cell ratio at every native size. No Cortex light/dark
palette is applied to the character art. The default Cortex Orbit artwork uses
a pearl-white shell, dark visor, mint eyes, and an overlapping-circle Cortex
chest emblem. The transparent atlas stays in the existing v2 layout under
`public/pets/cortex-orbit/`. With active turns, the native window
expands around a fixed centered sprite and adds a dark translucent Running card
below it. The card uses compact 36px rows, provider artwork from the shared
brand marks, a semantic green activity pulse, bounded ellipsis, and an overflow
count after four rows. It intentionally keeps one high-contrast neutral surface
across app themes because it floats over arbitrary third-party applications.

Activity animation is timer-driven in `DesktopPetWindow.tsx`. Under
`prefers-reduced-motion: reduce` it holds the first activity frame and disables
the 16-direction pointer-following sweep and stops the Running pulse/spinners.
The native window remains a `-webkit-app-region: drag` outside its visible
surfaces. The sprite and Running card opt into `no-drag` pointer handling so a
short press can recover the workspace and a press-drag can move the pet through
its restricted Electron bridge; the pet itself remains non-focusable and has no
workspace API. Right-click (or macOS Control-click) opens a native **Close Pet**
menu; Control-click is excluded from workspace-opening presses. Transparent
pixels outside the sprite/card remain click-through.
Verify transparency/no flash, apparent scale, click-to-restore, drag target,
provider-mark legibility, list expansion/collapse, and reduced motion at all
three sizes on a real display.

