## 21. WhatsApp auto-reply

The optional WhatsApp add-on starts a `whatsapp-web.js` client and displays a QR
code, state, and logs. Its general auto-reply ignores statuses, own messages,
unconfigured groups, blacklisted contacts, and empty bodies according to bot
configuration.

The WhatsApp settings dialog follows the setup flow: Connection (start/QR and the default provider) and the persona. Who it replies to, the reply limit, contacts and files, the account (rename, log out, remove) and logs sit behind an **Advanced settings** disclosure that is closed by default (`components/messengers/AdvancedSettings.tsx`; Telegram keeps its full layout).

Core installation does not provision WhatsApp's browser; the App Store runtime
package owns messenger dependencies and browser provisioning.

Stopping WhatsApp is explicit and remains visible as **Stopping** until the
local WhatsApp Web process has closed. Cortex does not permit another start
Session-load and catalog failures also offer **Ask Cortex to solve the issue**, including
generic not-found errors which do not qualify for writable repair. The error
surface freezes recent same-provider catalog and exact-session GET records
before later polling changes them. Clicking diagnosis starts an independent
agent turn with request IDs/status/timing, correlated server/catalog/resolver/
worker stages and running-app information; no broken transcript needs to load
first. Diagnosis uses Plan mode, denies escalation/approval, has a five-minute
deadline and permits only one concurrent diagnosis per target. Its completion
explicitly says that no repair was applied. English, Vietnamese and French UI
copy and diagnosis language follow the selected locale.

An exact local-session load error also offers **Self-fix**. This bounded recipe
refreshes the provider's derived session catalog, performs a fresh read of the
same provider/slug/session URL, and only then reopens it in the workspace or
popup. It does not rewrite provider transcripts, invent a replacement session,
or report success before that original-operation readback succeeds.

App Install, Browser Use, bounded session-operation, provider CLI update, and
Council-run errors use the same local
incident model. Session open, portable fork and active-chat handoff retain exact
host-owned stages without transcript/prompt content. Unexpected terminal
unexpected mutation failures report the existing filtered Sentry event and freeze local evidence in
parallel; neither path waits for the other. Reporting opt-out/offline state does
not remove local diagnosis, and diagnosis/repair still requires the user's
explicit choice.

App Install and Browser Use errors use the same **Ask Cortex to solve the issue** action.
App Store job evidence is bound to an app and an operation, with canonical
phase/progress/result codes. HTTP acceptance never means that installation
succeeded. The card keeps its installer-log shortcut and Docker recovery
controls. MCP lifecycle status also returns bounded `diagnosticContext` so an
agent can inspect its failed job without starting another paid turn.
Session-enabled App Store MCPs with the API 1.19 `errors:report` permission can
attach the same app-bound diagnosis when their startup or process runtime fails.
Only fixed fatal codes and the host-set provider/app identity are retained. The
chat never silently continues without an explicitly enabled broken MCP, and no
prompt, tool input/result, stderr, stack or path enters the diagnostic or Sentry
event.

Browser actions capture the original page/ref epoch, response status and timing.
On failure they attach only request IDs/method/status/resource type/origin and
console levels from the same tab during that action. A changed or unavailable
epoch discards network/console evidence. Agent browser errors receive this same
safe context directly. No click, submit, purchase or other mutation is replayed.
The error panel freezes host evidence before a later retry changes live state;
missing/expired records become explicitly unknown, rather than inferred success.
Native install lanes without host operation/manifest receipt evidence likewise
remain unknown; diagnosis does not certify their installed state.

The session collector covers Cortex's same-origin session/catalog GET transport.
Separate feature adapters observe App Store lifecycle responses and Browser Use
actions; there is no recorder of all application traffic. It keeps at most 200
records/256 KiB for ten minutes in memory, without tokens, arbitrary query
strings, request/response bodies or conversation text. Body/JSON/application
failures are observed where the catalog/worker consumers read their existing
response; responses and cancellation remain owned by those consumers.

The separate **Fix with LLM** action still runs with Full permission only for
recognized local operational errors. It has no repair-specific enforced
deadline or rollback transaction; outside the bounded session-open recipe it
has no required original-operation readback, so a finished attempt is not proof
of a repaired app. Both modes now require a
terminal completion event and surface in-band errors/auth failures rather than
silently treating EOF as completion.

Session catalogs separately recover from a corrupt current generation using
the previous valid generation, or rescan when no compatible snapshot remains.
These are recovery paths implemented by the existing runtime. Permanent
core-code fixes reach packaged Cortex through its release/updater; changing a
source checkout does not update the installed app. There is no general managed
temporary-fix or live core-code patch channel. The current capability audit and
proposed work are in [Cortex self-fix](../plans/cortex-self-fix/README.md).

during that interval, which prevents the saved login profile from being locked
by an overlapping hidden browser. A saved linked account reconnects without a
new QR code after a normal stop/start.

**Switching WhatsApp account.** WhatsApp settings → Account → *Log out of this
account* (or the `whatsapp_logout` MCP tool, which asks for approval) calls
`POST /api/bot {action:"logout",confirm:true}`. A connected worker unlinks the
device from the phone (`client.logout()`, so it leaves Linked devices) and exits
as a planned stop; otherwise, or if that fails, only the local session is
deleted and the result says `unlinkedFromPhone:false` so the user removes the
device on the phone. The saved profile `<state>/.wwebjs_auth` is deleted only
while the worker is stopped, an `account_reset` line in `bot.log` makes the
Accountant's observed-group list start fresh for the next account, and
configured companies are kept. The next start shows a QR for the new account.

**Signed out from the phone.** If the user removes the device on the phone (or
logs out there), WhatsApp reports `disconnected: LOGOUT`. The worker treats that as
a planned stop (exit 0, IPC `whatsapp-signed-out`) instead of a crash; the host
then deletes the dead `.wwebjs_auth` session after the worker exits and shows
"WhatsApp was signed out from your phone. Press Start to scan a new QR code."
The next Start shows a fresh QR. The WhatsApp **Settings** popup also has its own
Start/Stop button (and Show QR while a QR is waiting).

WhatsApp Web can take longer than usual to connect (a fresh profile, a slow
network). The worker waits up to 90 seconds for its socket (`authTimeoutMs`),
retries the start twice, and only then stops with a readable message ("could not
connect in time") instead of a bare `Waiting failed: 30000ms exceeded`. The
login-page watcher also accepts WhatsApp's exact **Use here** takeover prompt
after the owner starts that account; otherwise the modal hides both the socket
and QR and leaves the panel stuck on Starting. The next watcher tick forwards
the newly rendered QR through the existing UI-only channel. The
Account panel's `linked` state means an account finished linking (the worker's
`.wwebjs_auth/.account-linked` marker, or a profile holding the synced WhatsApp
Web data of an older link), not merely that a profile directory exists.

WhatsApp Auto Reply supports Claude, Codex, Grok, Antigravity, and Muse Code
subscription (`meta` internally); Local and Kimi are excluded because they have
no qualified messenger isolation profile. Each WhatsApp account has one default provider for a contact without a
mapping. Once a contact selects or creates a conversation, its provider and
session are pinned independently: one number can use Claude while another uses
Muse on the same linked account. A signed-out pinned provider is reported and
skipped, never silently replaced by another provider.

**Multiple accounts and conversations.** WhatsApp settings holds a horizontally
scrollable, keyboard-accessible account tab row. Personal (`legacy-default`)
keeps the existing auth/workspace paths; every additional account owns a
separate LocalAuth profile, worker process group, settings, QR/state/log files,
contacts and knowledge below `whatsapp-accounts/<accountId>/`. Accounts can be
connected simultaneously, but none auto-starts after Cortex relaunch. Start
reuses a linked profile without another QR. Add starts an isolated linking flow;
rename, Start/Stop, Log out and Remove affect only that account, while Personal
cannot be removed in v1. WhatsApp Accountant uses the same account tabs: each
linked account has its own observed groups, companies, reminders, receipt/report
workspaces and Google sync metadata. The Accountant instruction skill remains a
single shared policy so an owner edit applies consistently to every account.

Contacts and their provider sessions remain visible in the existing Auto-reply
tab—no transcript copy or second viewer is created. **View chats** opens the
active provider-owned session. In a WhatsApp contact session header, **Use this
provider for replies** selects that exact session for the number. **New
conversation** stores the chosen provider with no session ID so the
next inbound message creates it. The previous session keeps its own provider as
well as its ID, so **View chats** still opens (for example) a Codex transcript
after the next reply has been switched to a fresh Claude conversation.
Each WhatsApp contact row stays compact with **View chats** and one more-actions
button; shared-persona status is not repeated on the row. More actions opens a
portal dialog containing the lazy **Choose conversation** picker, start-new
provider choice, private folder and persona controls. The picker lists only
sessions from the contact's selected provider whose resolved working directory
exactly matches that contact workspace. Selecting a row reuses the existing
server-validated `select_conversation` path; it accepts no renderer path and
uses the displayed active session as a stale-selection fence.
Conversation changes are rejected while that
contact is replying and surface a simple retry action. Provider/cwd ownership is
revalidated server-side; a late old turn cannot replace a newer user selection.

Accountant company rows also offer **Choose conversation** beside **New
conversation**. The picker loads on demand and shows at most the provider's
conversations whose resolved working directory is exactly that company's
workspace. Choosing one resumes that provider-owned session; the current
conversation becomes the previous conversation. It cannot switch providers,
accept a renderer-supplied path, or select a same-named project from another
company. Busy turns and a stale current-session snapshot are rejected before
the account-scoped session map changes.

Claude/Codex run directly from the worker. Grok, Antigravity, and Muse use the
host-owned bounded provider broker: the worker supplies only account/contact or
company identity plus message text; the host derives the exact workspace,
policy and session, owns timeout/Stop cancellation, and compare-and-swap
publishes the result. The bot persists contact session mapping and emits
structured JSONL activity.

The bot's persona ("soul") — the system prompt it answers WhatsApp messages
with — is configured from the WhatsApp section's settings modal (opened via
the gear icon, which also holds the bot logs) and persisted as
`settings.whatsappSystemPrompt`. Claude receives it via
`--system-prompt` on every turn, resumed ones included (with
`--system-prompt-snapshot off` where the CLI supports it, since a recorded
prompt would otherwise be replayed); Codex has no such flag, so the bot writes it into
`whatsapp-autoreply/AGENTS.md`, which Codex picks up as instructions
automatically. Grok receives native rules, Antigravity receives ACP session
rules, and Muse receives its MSP system prompt. All paths re-read the current persona per message, so an edit
takes effect on the next reply of every contact without restarting the bot.

