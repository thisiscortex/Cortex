## 14. Computer control

The per-session **Computer** toggle injects a local MCP server into the selected
agent process. It exposes screen/cursor inspection, screenshots, mouse movement,
click/drag/scroll, text/key input, clipboard, application launch, active window,
display listing, waits, and recording tools.

The server supports native nut.js and optional PyAutoGUI backends. Mutating
calls are rate-limited, logged with a session ID, checked against a stop
sentinel, and aborted by a top-left failsafe corner. Screen/input permissions
are requested through Electron on macOS.

Disabling Computer persists the per-session setting and writes the stop
sentinel. Enabling it clears the sentinel. The MCP server is not globally
registered by default.

When the user asks the agent to operate the computer and Computer is off or a
macOS grant is missing, the agent enables the toggle itself (`session_settings_set`,
one approval card) and uses `computer_permissions_read` / `computer_permissions_open`
to open the exact Accessibility or Screen Recording pane for Cortex, rather than
listing manual steps. The user still flips the switch; the agent cannot grant it.

