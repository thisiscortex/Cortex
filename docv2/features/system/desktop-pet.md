# Desktop pet

The desktop pet is a separate always-on-top Electron surface reflecting active
Cortex turn state without owning conversation data. Overlay arbitration,
click-through, context menu, animation and persistence remain product/profile
scoped.

Owners: `electron/pet-*`, `electron/desktop-overlay-arbitration.js`,
`components/pets/`, `lib/pets/`, `public/pets/`.

Verify: `bun run verify:pets`, typecheck/build and real-display multi-monitor,
all-workspaces, click-through and capture-exclusion smoke.
