### Login renewal before stoppable CLI work

A Claude CLI renews an access token with 5 minutes or less left in its first
second (measured with CLI 2.1.295). The refresh token is single-use: the server
rotates it as soon as the request arrives. A CLI that is stopped while the reply
is pending (SIGTERM or SIGKILL), or whose reply takes longer than the CLI's own
30 s refresh timeout, loses the new grant; the next CLI then sends the rotated
token, gets HTTP 400 "OAuth token revoked", and clears the stored login. A
live-account lab reproduced this deterministically by withholding the token
reply and stopping the CLI; concurrent renewals (66 CLIs across three versions,
as when Cortex and W3I relaunch together) and SIGTERM with no reply pending were
safe. This was the "signed out after every update" report: an update leaves the
token expired overnight, then relaunched apps start CLIs that timeouts, Stop
and the installer used to kill.

`ensureClaudeLoginFresh` (`lib/claude-login-refresh.ts`) therefore renews a
stored login with under 6 minutes left before Cortex starts Claude CLI work it
can stop: turns and compaction (`lib/engines/claude.ts`), the 5 s model-catalog
probe (`lib/agent-models.ts`), Knowledge Graph and goal evaluation (SIGKILL on
timeout), side chats and AI Trader structured calls. The renewal is one
`claude --print --no-session-persistence /config` (a local command, no model
request), detached and unreferenced so neither a Cortex timeout nor a server
exit can stop it; callers wait at most 45 s and never stop it. Concurrent callers
share one renewal; across apps the CLI's own refresh lock coordinates. A known
fresh expiry is cached until the margin, and a renewal that leaves the login
short backs off 60 s. Environment tokens, API keys, gateways and signed-out
states are skipped. Cortex never writes the credential: the CLI renews it.
Remote-control servers (`lib/claude-remote-control/`) are not yet gated; a long
turn that crosses the 5-minute edge mid-run can still renew while stoppable.
`bun run verify:claude-login-refresh` covers the policy and the detached CLI.
If a login is still cleared, `claude-auth-diagnostics.log` in the app data
directory shows each renewal (with the CLI's own debug log), the moment the
watcher saw the stored login change, the Claude processes alive then, the
turn that raised the sign-in gate, and every CLI (from any app) that held the
shared refresh lock, flagging one that let go without saving a new login: the
refresh whose rotated grant was lost (`lib/claude-auth-diagnostics.ts`).
Every such event also carries `stores`: the app's own login and the shared one
side by side (token fingerprints, expiry, Keychain created/modified times), so a
cleared login can be read against what the shared login did at that moment. A
`shared Claude login changed` event records another tool rotating or replacing
the shared login, with the Claude processes alive then. A heartbeat every 15
minutes records both stores and the live Claude processes through quiet
stretches. Every 5 minutes, while the access token is unexpired, one request to
the usage endpoint checks whether the server still accepts it (the refresh token
is never sent): a `REJECTED by the server before it expired` line means the
grant was revoked server-side, and bounds when. A failed renewal quotes the
CLI's own OAuth/HTTP debug lines (tokens redacted). `CORTEX_CLAUDE_AUTH_PROBE=0`
turns the server check off.
The CLI itself logs only `status code 400` when it clears a login. When a renewal
or the watcher sees a login become `cleared` (Cortex's or the shared one, cleared
by any CLI), Cortex sends the refresh token it last saw, already rejected and
held only in memory, to the token endpoint once and logs the reply as
`serverReply` (HTTP status, error type and message, request id, and how old the
replayed token was). That is the server's own reason for the revocation.
`CORTEX_CLAUDE_AUTH_REPLAY=0` turns it off.

The macOS installer finds the running app only by its exact executable
(`ps` comm). It used `pgrep -f`/`pkill -f` on the executable path, which also
matched Claude turns whose hook/MCP command line names the packaged app
(`CORTEX_NODE_BIN`), reported them as "app did not quit in time" and SIGKILLed
them (`verify-installer-support.mjs`).

