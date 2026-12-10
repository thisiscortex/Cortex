### In-chat approval card for apps (additive to API 1.5)

An installed app that holds `approvals:request` and runs inside a provider turn
is spawned with `CORTEX_APP_APPROVAL_TURN_ID` and `CORTEX_APP_APPROVAL_ORIGIN`
(loopback origin) next to its host token. It may `POST {origin}/api/appstore/approvals`
with header `x-cortex-host-token` and `{appId, turnId, requestId, tool,
arguments}` (`requestId` 16–100 chars, `tool` ≤160, `arguments` an object whose
pretty JSON is ≤8,000 chars — larger answers 413, never truncated). Cortex shows
the turn's normal in-chat permission card (kind `tool`) with the complete
arguments and answers `{decision: "allow"|"deny", requestId}`. The request is
mandatory: Full/approve-all mode does not skip it, "always allow" is honoured once
and never remembered, and a missing turn, wrong or foreign token, missing
permission, non-loopback host or malformed body is refused. The app must treat
anything but `decision: "allow"` for its own `requestId` as denial.
`CORTEX_APP_APPROVAL_TURN_ID` is opaque: inside a Codex session process it is a
stable `codex-lease:<token>` reference that stays the same across the turns the
process serves and resolves to the turn running on that chat when the request
arrives (none running: `{decision: "deny"}`). Apps must send it back unchanged. A Cortex
without this route leaves the env unset, and the app may fall back to the native
`approvals.request` dialog above. `scripts/verify-appstore-app-approval.ts`
holds the contract; Mobile Publisher is the reference client.

Electron's private `POST /request` listener uses exact loopback Host, no browser
Origin/fetch-site, and a per-launch bearer. It has no approve/respond route. Its
URL/token are not renderer IPC or app/provider environment capabilities.


Fincept, Vibe-Trading, and fomo listing ownership is `products: ["w3i"]`.
W3I's `include=w3i` hosted catalog request exposes them; default and Cortex
requests do not. The signed registry remains shared download provenance. Native
app confirmation (`approvals.request`) is a shared App API 1.5 host contract
and uses the active Electron app name in the dialog title; it never changes
product identity based on an app-supplied field.

