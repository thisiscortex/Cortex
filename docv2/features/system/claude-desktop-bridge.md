# Claude Desktop bridge

The bridge observes local Claude Desktop sessions, routes its permission hook to
Cortex approvals and can press the exact native Stop control through a
generation/snapshot-bound receipt. It never borrows Desktop stdio or answers
website consent/trust dialogs.

Owners: `lib/external-session/`, matching APIs/components,
`electron/claude-desktop-bridge-*`, hook installer and native bridge.

Never use the user's unfinished Desktop task as an action fixture.

Verify: Claude Desktop bridge/approval/steering/runtime checks, typecheck/build,
then a physical hook-approved action and Stop in a disposable default-mode
Desktop session, including packaged native/hook-install context.
