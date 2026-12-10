## Claude Desktop control state

Claude Desktop control connections, pending outcomes and one-use action receipts
are process-memory state only; they expire after inactivity and are not restored
as authority after restart. Desktop session metadata/JSONL remain read-only.
Always allow returns only the CLI's suggested rules, saved by Claude Code to
its chosen destination (normally project-local settings), never in Cortex's
`approvals.json`. Website consent stays in Desktop; its rules are visible and
removable under Desktop Settings > Claude Code > Allowed sites.
`ELECTRON_CLAUDE_DESKTOP_HOST_URL`, `ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN` and
`ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN` are one-launch values, shared only by
Electron and Next, never renderer-visible, and removed from provider child
environments. The native host bearer stays in process memory; the hook bearer is
written to the private transient runtime file described below so the hook can
reach Cortex. The native adapter reads bounded permission/control
AX text without screenshots, cookie access or transcript-body logging and only
presses Stop. The Desktop permission hook persists three things outside Cortex's
own state: a managed script in `<data dir>/hooks/`, three hook entries in
`~/.claude/settings.json` (plus a one-time `settings.json.cortex-backup`), and
`<data dir>/claude-desktop-hook.env` (URL + token, 0600, removed at quit) or
`claude-desktop-hook.disabled` after the user turns the switch off. See
[Desktop bridge](CLAUDE_DESKTOP_BRIDGE.md).
Uninstall removes only Cortex's command, preserving other commands and matcher
metadata even inside a shared hook group. A live Desktop hook request remains
authoritative activity for the competing-send guard without native visibility.

