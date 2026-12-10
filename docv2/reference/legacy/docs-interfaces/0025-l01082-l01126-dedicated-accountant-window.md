## Dedicated Accountant window

`GET /api/accountant` returns active and previous conversation maps by company
slug. `GET /api/accountant?view=conversations&accountId=…&groupId=…` returns a
bounded, path-free list of existing sessions from the configured provider whose
resolved directory exactly matches that company workspace. `PATCH /api/accountant` accepts
`{action:"new_conversation", accountId, groupId, sessionId}` with the active
session ID visible to the user. The server validates the account/company mapping.
It returns 409 with `company_busy` or `session_changed` if the turn is active
or the displayed session has changed. A running worker that has not advertised
turn registration returns `worker_restart_required`.

The same PATCH route accepts
`{action:"select_conversation", accountId, groupId, provider, sessionId,
expectedSessionId}`. `expectedSessionId` may be `null` while a new conversation
is queued. The provider must remain the company's configured/current provider;
the selected session must exist in its catalog and resolve to the exact company
workspace. Renderer paths and extra fields are rejected. On success the selected
session becomes active and the prior active session becomes previous.

`window.claudeSessions.accountant.status()` returns `{ available, open,
surface }`. `window.claudeSessions.accountant.open(accountId?)` is accepted only
from the main Cortex workspace WebContents; Electron validates the optional
bounded WhatsApp account ID, rejects another renderer and opens or focuses one
independent top-level `Cortex Accountant` BrowserWindow at
`/accountant?accountId=<id>`. Calling Open again focuses the same window and
selects the requested account.

That window is context-isolated, sandboxed, and has no Node or filesystem
bridge. Its narrow preload exposes only `googleAccountSetup` (`start/status/show/acknowledge`)
and `accountant.openGoogleConsent(url)`, both restricted to the Accountant
window's same-origin top frame. Connect Google runs inline; the Google OAuth
consent URL opens in the main workspace's Internal Browser. Its dashboard uses the existing loopback `GET /api/bot`,
`POST /api/bot`, `GET /api/bot/qr`, and `/api/accountant/*` routes. Account tabs
scope those calls with `accountId`; omitted IDs retain Personal compatibility. Its
**Fetch current WhatsApp groups** action calls `POST /api/accountant/groups`,
which sends one fixed IPC command to the existing ready bot and returns
`{ ok, groupCount }`. It owns no WhatsApp client, credentials, company
workspace, connector secret, or bot lifecycle: closing it leaves the
`bot-manager` sidecar unchanged.

The Google bridge in `lib/accountant-google-api.ts` accepts the local grant when
Sheets is present and Drive is represented by either `drive.file` or `drive`.
It still rejects a grant with neither Drive scope before any API request.

