# Install as app

Provider-authored HTML can be installed as a sandboxed Cortex app after explicit
user action and provenance checks. Grants, launchers, deep links, background
work and privileged actions are host-owned. Native Electron/Tauri artifacts use
a separate verified local-runtime/install boundary.

Owners: `lib/installed-apps/`, `app/api/installed-apps/`,
`components/installed-apps/`, `electron/installed-app-*`, chat HTML chips.

After a provenance-valid inspection, the host can persist one Project-to-entry
association bound to the original source session. Other local sessions with the
same server-resolved cwd receive the same **Mini app** project bar through
`/api/installed-apps/project`; renderer input cannot nominate a path or source
session. The bar can drive the reviewed Install → Prepare → Dependencies →
Build → Install native setup sequence without bypassing Electron confirmation.

Never infer authored provenance from renderer output, grant the highest level
to downloaded code, or expose a host bearer to preload/page code. Unknown
install/update outcome is not success.

Verify: `bun run verify:installed-apps`, visualize/file-preview/Markdown,
typecheck, Electron syntax/build, real macOS launcher/deep-link/revoke/uninstall
and physical Windows x64 shortcut/AUMID/process cleanup.
