## Native read and Stop

The Node-API adapter (`native/claude-desktop-bridge/bridge.mm`) runs in the
Electron process's Accessibility context, targets the fixed Claude bundle ID and
exactly one `claude.ai/epitaxy/local_<id>` document, and reads only
controls/permission copy (no screenshots, cookies or tokens). It reports
`phase`, `canStop` and any read-only permission dialog. The only action is
`stop`: it needs a one-use 15 s receipt bound to the identity generation and the
native snapshot hash, rechecks both immediately before `AXPress`, and is
confirmed only by a fresh idle snapshot with no Stop control. Unknown app
versions (qualified: 2.26454.0) expose no mutation. The session must be selected
in Desktop for the native read to work; the hook path does not need that.

Identity (`claude-desktop-metadata.ts`) maps the CLI session ID (Cortex's) to
Desktop's `local_…` ID from `claude-code-sessions` metadata; absent, archived or
ambiguous mappings have no native read or Stop. Hook requests are keyed by CLI
session ID and need no metadata.

