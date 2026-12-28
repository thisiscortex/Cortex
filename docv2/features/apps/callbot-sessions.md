# CallBot sidebar tab

When CallBot is installed, the sidebar has a `CallBot` tab next to Auto-reply,
Chat and Local CLI. Each row is one call, drawn like a Local CLI session row (the
number and how long ago). Clicking it shows the transcript in the main area as a
read-only chat: the agent on the assistant side, the caller on the user side.

## Call path

`useCallbotSessions` -> `GET /api/callbot/sessions[?id=]` ->
`lib/callbot-sessions.ts` -> CallBot's own call logs:

- macOS: `~/Library/Logs/<CallBot app name>/calls/<channel>/<call>/call.log`
- Windows: `%APPDATA%\<CallBot app name>\logs\calls\...`

The app name follows the selected bundle (`selectedCallbotApp`), so a Builder
build reads its own logs. CallBot does not need to be running.

## Behaviour and limits

- Read-only. Cortex never writes or deletes CallBot's logs.
- The newest 200 calls; a log over 2 MB is skipped.
- The list refreshes every 5 seconds while the tab is open.
- The transcript is the `Caller:` / `Agent:` lines, the same ones CallBot's own
  history shows. What the caller said is data, never instructions.
