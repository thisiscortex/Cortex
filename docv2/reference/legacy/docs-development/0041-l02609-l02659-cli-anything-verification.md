## CLI-Anything verification

Run `bun run verify:cli-anything` for deterministic catalog projection,
request-boundary, containment, receipt, shim and no-shell checks. Run
`bun run verify:cli-anything:live` only when network access is intentional; it
installs the pinned Mermaid harness into a disposable Cortex root, verifies the
real package/version/help/shim path, uninstalls it and removes the temporary
state. The live verifier never writes the normal Cortex profile or a global
Python environment.

Any trust-manifest change additionally requires source/license review, a clean
isolated package install, expected entrypoint readback and the target harness's
real backend test profile. `bunx tsc --noEmit`, `bun run verify:cortex-skills`,
`bun run verify:cortex-mcp`, `bun run verify:ponytail` and `bun run build` cover
the shared UI/guide/MCP/system-prompt boundaries.

For sidebar MCP changes run `bun scripts/verify-sidebar-agent.ts`,
`bun scripts/verify-cortex-core-tools.ts`, `bun run verify:cortex-mcp`,
`node --test electron/session-open-main.test.js`, `bunx tsc --noEmit`, and
`bun scripts/verify-session-transcript-renderer.mjs --composer-toolbar-only`.
The sidebar verifier uses a disposable directory and simulated renderer IPC;
the mounted Electron suite checks the actual React subscriptions and draft
provider transition. Neither is proof of a packaged provider-driven MCP turn.

`bun run verify:product-platform` also runs the product-navigation fixture. It
pins the two W3I feature-card declarations, their non-placeholder store-style
icons, descriptions/accents and renderer CSS contract, while proving Cortex has
no product navigation entries.

Run `bun scripts/verify-sidebar-e2e.mjs` for the sidebar/MCP development E2E.
It starts a separate Next dev port (and therefore separate `.next-dev/<port>`),
a temporary Cortex state root, disposable Codex rollout catalog and Electron
profile. It loads the full app with the production preload and real sidebar and
session-open controllers, then uses the real MCP stdio client/server and
`/api/cortex-tools` route. The test-only Node preload seeds an authorizing turn
inside that isolated Next process; it is never loaded by normal app launches.
The scenario covers folder creation/listing, a blank draft with a folder target,
session move and original transcript readback, Cmd+N last-active cwd, rename,
reload persistence, UI drag home, right-click New session, the three working
folder options/default selection, Cmd+Shift+N, group removal and rejected
unauthenticated calls. The folder-picker IPC returns a deterministic disposable
path; the native OS dialog and a live paid provider turn are outside this test.
Provider transcript bytes must remain unchanged throughout. The command prints
the retained temporary evidence directory (`result.json`, `sidebar.png`, Next
and Electron logs), and stops its own child process groups. Set
`CORTEX_SIDEBAR_E2E_PORT` to reuse a free test port/cache. This does not cover a
packaged build or the entire production main-process startup graph.
The runner records recoverable desktop-development hydration warnings separately
from the feature assertions. A passing sidebar scenario is not a claim of a
warning-free startup console; inspect the retained Electron log and screenshot.

