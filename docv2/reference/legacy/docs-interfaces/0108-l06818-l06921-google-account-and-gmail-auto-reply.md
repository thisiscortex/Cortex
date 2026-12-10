## Google Account and Gmail Auto-Reply

`GET /api/google-account` reports setup and connection state. The renderer
starts and resumes setup through the desktop bridge, and completes consent
in Cortex Internal Browser. The consent URL is still restricted to the exact
Google OAuth origin/path before the renderer opens it. Disconnect revokes the Google grant and clears the
local refresh token. It preserves the owned project and client. The setup
requests Gmail read and compose, Drive file access, Sheets read and write,
and Docs read in one consent.
Settings GET reads the encrypted local client/grant state without a Google
network round-trip, so its Connected row and avatar render promptly. Connect
POST and provider/data operations still perform a real refresh probe. Successful
status results are cached for 30 seconds; pending consent uses a one-second
cache and disconnected/error checks use five seconds.

The native setup wizard reuses only the exact `Cortex Google Cloud MCP` Desktop
client in the pinned project. If that client has Google's maximum two secrets
and neither existing value can be recovered, one setup run may remove the
unambiguously oldest secret and create one replacement. It refuses to rotate
when there are not exactly two orderable rows, when the client/project identity
is not pinned, or after one rotation attempt in the same run.
Retries for an already saved client preserve the Google browser session so a
Console failure does not force password and 2FA again. First-time setup starts
from a cleared Google session, and Disconnect explicitly clears it. If project
quota recovery asks the user to choose an existing project, that
explicit choice discards the older saved client metadata only for the setup
flow—even when the same project is selected—so the wizard obtains a currently
readable secret. The encrypted credential on disk is replaced only after
successful setup. A different client ID/project may replace the old local
record only through that explicit picker choice; the authenticated Google
browser session remains intact.

The consent step explains that this is the user's private connection and
shows how to proceed if Google reports that the app is unverified. Google
Account displays a muted note about local token storage and the email and
file contents sent to the AI provider when it reads them.

Gmail Auto-Reply has two mail sources, stored as `source` (`google`, the default,
or `connector`) and changed only while it is off (`stop_before_switching` 409).
The connector source reaches Gmail through the connector the user's Claude
(claude.ai, `claude -p`) or Codex (`features.apps`) account already has, one
restricted provider turn per call (`lib/gmail-auto-reply/connector-agent.ts`,
`connector-mailbox.ts`): `inbox` (also reports the mailbox it read, which stands
in for a `profile` turn for 10 minutes and is verified against the linked account
before any message is returned), `profile` and `send`. Claude turns name their
allowed tools (read tools only; the send turn adds `reply`), every other Gmail
tool is denied, and each result is checked afterwards: a reading turn that
touched a write tool, a send turn without exactly one `reply`, or an answer
without a successful Gmail call (the model invents addresses otherwise) fails.
`POST /api/gmail-auto-reply` `connect` asks both providers who they are and
links the answer, or returns `{choices:[{provider, account}]}` when the mailboxes
differ; a repeat call with `provider` links that one. The linked provider is
stored as `connectorProvider` and keeps serving the connector turns, while
`provider` still only classifies. Connector errors keep stable codes
(`gmail_connector_unavailable`, `gmail_connector_needs_auth`,
`connector_provider_signed_out`, `connector_provider_unsupported`,
`connector_tool_rejected`, `connector_send_failed`, `connector_timeout`,
`connector_failed`). A claude.ai connector can be cold on the first turn, so a
turn with no Gmail call is retried up to three times; that is safe because
nothing was read or sent. Replies cannot carry a Message-ID or be found later, so
an uncertain send is held as `unknown` and never retried.

The `google_cloud` stdio server sends operation requests to
`POST /api/google-cloud/mcp` through an instance grant scoped to the
provider turn or lease. Phase 1 exposes canonical `gmail_*` tools for profile,
search/batch read, attachment save, labels/modify/trash, drafts and send/reply/
forward; `drive_*` for whole-Drive discovery, metadata/content/export/upload/
create/copy/update/share/trash; `docs_get/edit/batch_update`; and
`sheets_metadata/read/search_rows/write/append/batch_update`. `mail_*` remains
as a one-version compatibility alias; the old advertised `gmail_status`,
`gmail_connect`, `gmail_get_thread` and `gmail_disconnect` names are removed.
The MCP includes its cwd as an authenticated workspace claim; the host validates
it before local IO. Read tools need no host card, reversible writes rely on the
provider/session permission decision, and send, reply, forward, draft-send,
share and trash always show the resolved operation in a mandatory Cortex card.
Google credentials are never in the provider environment or response.

`GET /api/gmail-auto-reply` returns connection status, rules, the chosen
`provider` (`claude | codex | grok`, or `null` for Cortex's default), whether the
add-on is `installed`, worker state and activity. A connection that cannot be
read (for example a locked credential vault) reads as `connected: false` with a
`connection.error` code instead of failing the whole response. `POST` accepts
`save` and `enable` with `rules`, `provider` with `provider`, and `disable`.
`enable` answers `app_not_installed` (409) while the Gmail Auto-Reply add-on is
not installed, and the worker skips every check until it is installed again.
Rules contain `id` and free-form `text`. The compatibility `preview` action
evaluates at most three Inbox messages without writing. Both methods require
the local `x-cortex-gmail-auto-reply: 1` intent header and no cross-origin
access. The worker uses Gmail History directly and preserves the durable
per-message ledger across restarts.

`GET /api/gmail-auto-reply/threads` lists the thread journal for the worker's
account, newest first (`{account, threads: [{threadId, subject, from, status,
updatedAt, count, needsReview}]}`); `?id=<threadId>` returns one thread with
its messages. `POST {action: 'resolve', threadId, messageId}` marks a held
message (`review` or `unknown`) as handled by the user; it sends nothing.
Same intent header; `app_not_installed` (409) without the add-on.

A message is held for review when the classifier is not sure: no single rule
clearly applies, rules conflict, the rule lacks the facts a reply needs, or the
email tries to steer the assistant. The model's short reason is kept (bounded,
plain text). Cortex never answers a held message on its own; the user answers
it in Gmail and marks it handled.

