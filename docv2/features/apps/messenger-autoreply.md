# WhatsApp and Telegram Auto-Reply

WhatsApp and Telegram have independent login/profile, sidecar lifecycle,
provider selection, reply scope/limit/blacklist and logs. The current Core code
still resolves WhatsApp from bundled Core source while Telegram requires an
installed App Store runtime. The external owner verifier builds and installs
both app-owned runtimes. That ownership mismatch is an open P0; do not document
both as qualified installed runtimes until Core and the owner contract agree.

Start/Stop must account for orphaned process groups; “not in UI state” is not
proof a worker stopped.

Owners: external `cortex-messenger-runtime`, `lib/messengers/`, bot/Telegram
managers/config, sidecar process owner, matching APIs/components.

Provider execution profiles are restricted and differ from ordinary chat.
Secrets/session strings must never reach logs/releases/support archives.

The standalone desktop installer installs the Puppeteer JavaScript runtime but
does not make application installation depend on Puppeteer's optional browser
download. WhatsApp provisions or repairs its isolated browser lazily when the
user starts that feature; a browser download failure must not roll back the
desktop application or unrelated support tools.

Current evidence: app-owned darwin-arm64 Telegram/WhatsApp build and release
verification pass; Core Telegram, sidecar and Accountant aggregates pass. Core's
cross-runtime `verify:messenger-runtime` fails on the WhatsApp ownership mismatch.
Real linked-account proof remains separate.

## WhatsApp accounts and their jobs

Each WhatsApp account has its own linked session, worker process, settings,
contacts and logs. It can do two independent jobs:

- **Auto-reply** to direct messages follows that account's provider setting
  (Off turns it off). The "What each number does" card switches it without
  restarting the worker.
- **Accountant** answers the account's configured company groups. It is the
  `accountant` flag in `whatsapp-accounts.json`, the Accountant switch
  on the same card, in WhatsApp settings and in the Accountant window. It also needs the App Store
  subscription. See [Accountant](accountant.md#which-whatsapp-account).

For a clean split, keep auto-reply on for account 1 with Accountant off, and
keep auto-reply off for account 2 with Accountant on. One number may still do
both jobs; they then share its worker, so Stop stops both.

Registry entries saved before the flag existed count as `accountant: true`, so
an upgrade changes nothing and no session moves. The Personal account keeps
`settings.json`, `.wwebjs_auth/` and `whatsapp-autoreply/`. A newly added
account starts with auto-reply off and Accountant off.

`POST /api/bot` with `{action:"set_accountant", accountId, enabled}` changes the
flag. The worker reads it only at start, so a running account restarts on the
same session. The change is refused while a reply is in progress.

The accounts still share `sessions.json` (keys are namespaced by account) and
the Accountant skill file.

Verify: `bun run verify:whatsapp-multi-account` (includes
`verify-whatsapp-account-roles.ts`, with a fake worker).

## WhatsApp inbound replay protection

The bundled WhatsApp worker shares `bot/shared/inbound.js` between direct
messages and Accountant. The only delivery identity within one account and
chat is the WhatsApp stanza ID. Accept the structured ID or its serialized
forms, including the underlying message data. Skip messages with no usable
ID and log `inbound_missing_id` before downloading or calling the provider.
Different IDs remain separate even with identical attachments and text.
Separate machines do not share claims. New `mid-` claims use hex encoding
for filesystem safety. Earlier hashed claims age out independently and
cannot suppress pre-upgrade redeliveries.

Within a worker, reserve before inserting a DM into its quiet-period batch or
a group message into its company queue. Duplicates cannot extend the quiet
period. At dispatch, each message competes for an exclusive file under the
account run directory's `.inbound-v1`. Only winners go into the prompt.
Claim files hold phase markers and a worker PID. A daily sweep on activity
removes claims older than 30 days. Storage failure skips processing.

Preflight errors release the claim for redelivery. A new worker can recover
a preparing claim after the old PID disappears. Seal the claim before any
provider call or reply. A crash or uncertain result after that point needs
review and will not automatically repeat the action. A failed provider call
can produce a fallback reply. A failed WhatsApp send never triggers a second
send. Messages queued only in memory require redelivery after a crash.

Use `messageKey` to correlate `inbound_claimed`, `inbound_finished` and
`inbound_duplicate` in the account event log. Direct batch events carry
`messageKeys`. Count duplicate events separately from unique affected IDs
and from replies. Treat the encoded ID as sensitive and alias it before sharing logs.
Run `node --test bot/shared/inbound.test.js bot/accountant/receipt-sync.test.js`
for replay, worker races, restart, send uncertainty and receipt checks.

Verify: Telegram/autoreply/sidecar lifecycle suites, the app-owned release
ladder, Core cross-runtime ownership and real disposable linked accounts.

### Troubleshooting a second Accountant reply

For configured groups, the listener snapshots arrival before chat lookup.
The guard emits `accountant_inbound` before claim or queue decisions.
Compare `receivedAt` (local epoch milliseconds), `waTimestamp` (WhatsApp
epoch seconds), and the claim event's UTC timestamp to distinguish queue
time from delivery time. Each callback has a unique `deliveryId` propagated
to later events, including duplicate skips. The worker PID helps identify
overlapping processes. `idKey`, `serializedKey`, `alternateKey` and `rawKey`
represent only the stanza parts of the structured ID, serialized ID, $1
and raw data ID. Optional parent and quote IDs are diagnostic only.
Shared parents can represent distinct attachments and never block processing.
JPEG dimensions in `receipt_saved` come from the downloaded frame header.
Dimensions and HD flags can be absent. Neither implies why two IDs exist.

Use a redacted report for support. Do not share raw bot.log, message keys,
contact details, links, media credentials or message text. Trace fields
are available only for new events after the worker update and restart.

Run `bun scripts/wa-accountant.cjs check` from the checkout or the installed
data directory. A standalone copy works with Node or Bun. Use `--root` for
a different state directory. By default the timeline shows the last 120
Accountant events. Add `--at 2026-12-25T17:23:02Z` to select five minutes
on either side. Compare D (delivery), M (message) and W (worker) within
one report. A dash means unavailable. Only share the output of `check`.
The local `list` and `export T1` commands expose company names and private
skill data respectively.

## Socket log

The WhatsApp worker writes `bot.socket.log` beside each account's `bot.log` (`bot/shared/socket-log.js`; rotates once at 5 MB; override with `CORTEX_WHATSAPP_SOCKET_LOG_FILE`). Layers: `frame` (raw WebSocket frames both ways, time and size), `stanza` (message, receipt and ack nodes the client sends; its receipt for an incoming message carries that message's ID), `store` (live message added, or sent message ack changed). Incoming protocol nodes are not decoded: WhatsApp Web keeps a private reference to its decoder. Entries use the same `messageKey` as `bot.log`, hash chat and sender addresses, and never hold content. `scripts/wa-accountant.cjs check` includes them.

## HD photos arrive as two messages

WhatsApp sends an HD photo or video as a standard message followed by a hidden
HD child (`associationType` ending in `_DUAL_UPLOAD`, `parentMsgKey`). The
inbound guard claims the child under its parent's ID, so the pair is handled
once. Accountant reads the HD file (see the Accountant doc). Album items also name a parent but are separate
pictures and are not merged. The diagnostics record `association`,
`contentHash` (receipt bytes) and `sentKey` (the reply's ID).
