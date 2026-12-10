### WhatsApp Accountant

Each company's **Start new conversation** action detaches its active agent
conversation. The next accounting message or scheduled reminder opens a fresh
conversation with that company's provider. **Open previous conversation** keeps
the prior chat accessible. The company workspace, receipts and ledger stay in
place. The action asks the user to retry if the company agent is busy. Older
conversations remain available from the company workspace's history.

In Electron, the WhatsApp sidebar and installed App Store card open a single
dedicated top-level **Cortex Accountant** management window. It shows the
existing bot connection/QR lifecycle, company and connector health, observed
groups, and the shared company settings flow. The window is a management
surface only: closing it does not stop the bot, and it never starts a second
WhatsApp Web client or uses the standalone Accountant's state. Web-only use
retains the settings-modal fallback.

The dashboard and shared settings flow first select a WhatsApp account, then map
that account's explicit WhatsApp groups to companies. Switching the account tab
does not start, stop or mutate another account; every request carries the bounded
account ID and the server derives all paths. The dashboard shows the selected
account label, status and only its companies/connector state.
Account tabs keep the full account label visible and put the status word in the
dot tooltip/accessibility name. The header does not repeat the label. Start is
the only primary action while stopped; company management stays secondary.
Start/sync and group refresh reuse the same progress bar, and the four health
signals share one compact row with an explicit **Connect Google** next step.
In the dedicated Accountant window that action performs one native handoff:
focus the main Cortex workspace and open Settings → Google Account. The existing
Settings owner then runs the normal setup and Internal Browser consent flow;
the Accountant renderer receives no credential or browser capability.
An already-linked but stopped account says **Start WhatsApp**; only an unlinked
account says **Log in** and proceeds to QR. Syncing is a distinct progress state.
Previously fetched group metadata remains visible from the account-owned cache
while stopped. The first discovery and every explicit refresh require that same
account's WhatsApp client to be Connected; Cortex never opens a second hidden
client against the LocalAuth profile. If the worker started without Accountant
entitlement, group Fetch stays disabled and names the subscription/start gate.
When WhatsApp is connected, the bot records its current group list and
**Fetch current WhatsApp groups** queries that same running client again; no
second WhatsApp Web session is started. Discovered groups expose their cached
member names and phone numbers in the company form, so the owner can select
employees with checkboxes instead of entering their phone numbers manually.
The company editor chooses a group by name, derives its hidden workspace slug,
accepts additional employee phones as removable chips, and keeps **Fetch
groups** beside the member-discovery hint. The shared policy editor is labelled
**Accountant instructions**; its on-disk canonical filename remains unchanged.
Each company has an isolated workspace: Personal uses
`whatsapp-autoreply/companies/<slug>/`, while an additional account uses
`whatsapp-accounts/<accountId>/whatsapp-autoreply/companies/<slug>/`.
The remote Drive hierarchy likewise includes the account label before the
company. Each workspace has its own agent instructions, CLI session, receipt folders, `ledger.csv`,
and bounded backups. Only configured groups enter this workflow; direct
messages continue through the ordinary auto-reply path. The owner can send
`!groupid` from the linked account to discover a group id for configuration.

For a configured company, the bot processes accounting-relevant questions and
receipt images, records a receipt only after the company agent emits its
machine-readable confirmation, and stays silent for unrelated group chatter.
It can send restart-safe cron reminders. Company turns use Claude or Codex,
with per-company cwd isolation; the Local provider is not used for the
accountant workflow. Optional Google Drive receipt upload, Google Sheets
company-config synchronization, and existing company report-template sync are
managed through the Accountant APIs and settings modal. They need the Cortex
Google Account connection on this device with Sheets plus either the bounded
`drive.file` scope or the full `drive` scope; provider
plugins are not the credential or transport boundary. The agent records and
reports only—it never initiates payments or money movement.

Accountant configuration, group observations, reminders, Google Sheets/Drive
metadata and report state are account-owned. A worker with Accountant disabled
does not load or warn about Accountant configuration. Reminder delivery records
advance only after WhatsApp confirms a successful send. The canonical
Accountant `Skill.md` is intentionally shared across accounts; generated company
copies are refreshed in every account workspace.

WhatsApp auto-reply is free and ships with Core (`bot/`, provisioned from the
support bundle). The WhatsApp Accountant in the same worker needs the App Store
install and an active subscription: the host checks both at Start and the worker
ignores groups and reminders otherwise. Telegram's runtime is an App Store
artifact package from `thisiscortex/cortex-messenger-runtime` (App API 1.15+);
its Start requires the installed receipt. Install does not connect or enable
auto-reply. Old installed flags need Install/Repair, so the App Store card
offers Get for them and the sidebar row shows the start error. Update, Repair and Uninstall stop the sidecar and wait for its
process group before touching its runtime. Ordinary uninstall disables providers
and preserves login/persona/workspaces; explicit Unlink removes login. Both
sidecars send keyed session mapping updates to Core so concurrent replies do
not overwrite each other's contact history.

