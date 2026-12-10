### iOS Simulator host and MCP

Electron binds a random IPv4-loopback origin before packaged Next starts; the
development launcher allocates the port and one launch bearer before starting
either sibling. `POST /v1/capability` accepts that bearer plus exact
`{owner,turnId,workspaceRoot,mutations}` and returns no token unless a non-detached durable session owns
the device. `POST /v1/revoke` uses the launch bearer. `POST /v1/action` instead
requires the returned random capability, which is bound to owner, turn and
attachment generation for at most two hours. All routes reject `Origin`,
non-loopback peers, wrong method/content type, extra fields and bodies above
32 KiB. `POST /v1/approve-build` also requires the launch bearer and exact
`{token,turnId,workspaceRoot}`, then marks only the matching mutation-capable
token/turn/workspace with a 60-second single-use grant;
`build_start` consumes it before Electron starts native work.

The local session routes revoke capabilities after every provider attempt and
put only `{origin,token,expiresAt,mutations}` in `cortexContext`. The Cortex MCP registers
`ios_simulator_status`, `ios_simulator_screenshot`,
`ios_simulator_describe_ui`, `ios_simulator_tap`, `ios_simulator_swipe`,
`ios_simulator_type` and `ios_simulator_button` only when both values validate.
Non-Plan turns with a canonical workspace and approval owner additionally get
`ios_simulator_build_and_run` and `ios_simulator_build_status`. The former calls
loopback-only `POST /api/ios-simulator/build-approval`; that route waits on the
live turn approval registry before granting Electron's one-use authorization.
Screenshots return one native MCP JPEG image block; accessibility returns at
most 250 allowlisted nodes without control values. No simulator tool can attach,
switch, erase, reset or shut down a device.

Provider MCP configuration contains `node launcher.mjs <private-handoff-path>`,
not bearer values. The handoff is a versioned owner-only JSON envelope with a
60-second expiry; the launcher validates and unlinks it before starting
`server.mjs`. Codex argv, Claude's MCP JSON and temporary Antigravity/Grok/Kimi
configuration therefore carry only a short-lived path. A handoff that is not
consumed is removed by a host timer.

