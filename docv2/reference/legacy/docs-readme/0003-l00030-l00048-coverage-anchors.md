## Coverage anchors

The maintained set is intentionally auditable:

- `CODEBASE_MAP.md` names every tracked source path under `app/`, `components/`,
  `lib/`, `electron/`, and `scripts/` or maps an API file through its exact route.
- `INTERFACES.md` has an exact route/method inventory and exact native-browser
  action list in addition to conceptual groupings.
- `THEMING.md` enumerates every root theme token and the non-CSS xterm/WebGL/
  native-window consumers.
- `DATA_AND_STATE.md` separates provider state, Cortex state, imported projects,
  Electron `userData`, extension storage, renderer `localStorage`, secrets, and
  network egress.
- `FEATURES.md` records shipped behavior and explicit non-features; `plans/`
  does not count as proof that a feature shipped.

These anchors make drift detectable, but they are not permission to edit from
the docs alone. Read the named producer and consumer before changing a contract.

