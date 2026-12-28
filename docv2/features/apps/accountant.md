# Accountant

Accountant manages company-specific WhatsApp accounting workflows, Google
Sheets/Drive/report receipts, shared instructions and a dedicated management
window. Setup validates the complete plan before one explicit apply operation.

## Which WhatsApp account

Companies, Google files and reminders are stored per WhatsApp account. Only an
account with the Accountant switch on handles company groups, group discovery and
reminders; `startBot` sets `CORTEX_ACCOUNTANT_ENABLED` from that flag and the
subscription. Several accounts may have it on. Turning it off keeps the stored
companies, and receipts already recorded still sync to Google.

The window opens on an account that has it on. Agent `accountant_*` tools that
omit `accountId` use Personal if it has it on, else the first account that does.
Turning auto-reply off does not affect Accountant: the company's provider,
its conversation or the account's default provider still answers.

## Company workspaces

The worker installs the shared instructions at
`.agents/skills/whatsapp-accountant/SKILL.md` in each company workspace.
Packaged launches supply a single Markdown file. Development may provide the
entire skill directory. Both inputs produce the same instruction path.

In Settings, new companies default to English for Reply language. The dropdown
sorts by display name and preserves saved language codes when editing a company.
The provider picker uses the signed-in WhatsApp providers from
`GET /api/bot/auto-reply-default` on open, focus, sign-out and before saving a
new selection. Unavailable providers are disabled. Editing unrelated settings
preserves an existing provider, including an inherited session provider.
The employee phone field shows a US (+1) example without prefill.

Custom reminders use a local date and time with no repeat, daily, weekly or
monthly recurrence. The existing `reminder_cron` field stores these as
`weekly:2027-01-31T09:15` (prefixes `once`, `daily`, `weekly`, `monthly`).
Settings requires a future start for a changed schedule. The worker uses
`bot/accountant/cron.js` to find the most recent due occurrence, never before
the start. Short months use the last day and retain the original day next month.
Presets and Advanced still use cron expressions. Choosing Off stores `off` in
`reminder_cron` and skips delivery without clearing the message. The message
appears below the schedule controls only for an active schedule.

## Read-only templates and company reports

The analysis card keeps the preview or active status, column, row, document
and pattern counts, and report links visible. Expand individual rows to inspect
tests, account sources and codes, skill instructions, numbered review questions
or posting patterns. Pattern-specific CSV examples and vendor controls are
inside Posting patterns. Expanding a row never activates the skill.

In Manage companies, enter a company name and paste the exact Google Sheets tab
URL, or upload a local CSV/XLSX. Analyze template previews the observed values,
posting patterns and synthetic CSV. Saving the first tested template activates it automatically with the stored
starting number (default 1). Receipt sync also activates an existing first
draft. The company, source and verified account directory must match. Later
regenerations require explicit selection to replace an active version. An old template destination is
never reused for posting. The standard receipt report still works without a
template.

The company editor requests live progress with `Accept: application/x-ndjson`
on template POST and company PUT. Each progress event describes a real step
such as reading the sheet, writing or repairing the skill, running tests or
researching the chart of accounts. The panel shows elapsed time and uses
a determinate bar only when replay has a known document count. The last
event carries the original status and JSON result. Other clients keep the
ordinary JSON response and HTTP status.

The template is read-only across every tab. The first eligible posting creates
a separate Sheet and a UTF-8 CSV under the verified company Drive folder. Both
files are reused. The template's transaction history stays out of those files.
Every posting line in both outputs includes the Drive URL of its original
receipt. The host populates an existing `receipt_url` column (case insensitive)
or adds it at the end, outside the learned layout. Sheets cells are clickable,
and CSV contains the plain URL. The next sync backfills older entries using
their saved upload references without allocating another serial. This does
not grant access to the files or change the source template.
The configuration sheet also refuses a configured template spreadsheet ID.
A local upload is stored by digest in the company's local configuration.
Re-upload legacy files without source rows and regenerate legacy skills before use.

Analyze and save can send headers, sample formulas and up to 250 rows (first
and last 125 for larger tables) to the configured AI provider. The prompt
limit is 240 KB. The provider defines field meanings, grouping, scenarios,
input facts, build/decode/validation functions and positive and negative tests.
Analyze rereads the source and can reuse a verified result. Regenerate skill
forces new inference. A failed check returns the draft and failure to the
provider for repair, with at most three attempts. Learning runs outside the
account report queue. Only the draft state transition needs that queue.

Generated functions run in fresh QuickJS WebAssembly contexts without Node
bindings or a module loader. Each call has a 100 ms deadline, a 12 MiB memory
limit and a 256 KiB stack limit. The host checks width, types, formula slots,
repeatability, synthetic expected rows and rejection cases. It decodes and
rebuilds every historical group and compares all cells exactly. Blocks are
limited to 250 rows. Passing proves reproduction of examples. Review inferred rules and questions in the analysis card.

The active skill is scoped by WhatsApp account, company slug and group.
The host keeps versions, approvals, pending work, output IDs and revisions in
the account's config/templates directory. The worker loads instructions and
sample inputs from current.json on each turn. It keeps the standard ledger.csv
intake record and writes basename.posting.json with version, pattern, input and
supporting evidence. The host executes the approved builder and validator.
The agent names uncertain fields in the receipt reply. Vendor overrides require an owner
action in Settings. Reanalyze a changed source and review its new version.
A pending posting blocks switching templates. Restoring a skill leaves posted
transactions intact.

The writer checks the previously observed Sheet values and CSV checksum.
A retry recognizes a committed write after a lost response. A moved file,
conflicting manual edit or uncertain creation stays pending for review.
The template rules are written to `report-template.md` in the company workspace;
each turn only names the file and its revision, so the agent reads it again only
when it changes.

While a turn is being worked on, the group sees the bot as typing.

Sync is sequential across the two files. A WhatsApp intake reply is not proof
of remote sync. Inspect the report links and sync errors in Settings.

Supported layouts have one flat, unique header row. Analysis is limited to
100 columns, 10,000 rows and 300,000 data cells, with a 2 MB local upload limit.
Google Sheets supports direct formatting, widths, simple validation, row
formulas and a trailing SUM row. Merged, protected or conditional ranges and
external formulas are rejected. XLSX import handles one worksheet and a subset
of styling. CSV preserves an inferred delimiter, quoting convention, BOM and
line endings. Review numeric and date representation before import.

Implementation lives in lib/accountant-template, app/api/accountant/template,
components/accountant/TemplateReview.tsx and bot/accountant/template.js.
Run `bun test ./lib/accountant-template/` separately from the direct Google
test so each process has its own isolated account paths.

### Company account directory

For a ledger, the author identifies account, counter-account and side columns,
split markers, probable country and language. The host counts actual codes in
all rows, preserving string identifiers. The research step requires signed-in
Codex with live search even when another provider wrote the skill. Its only
template-derived inputs are two-letter country and language codes. A missing
jurisdiction, missing search event, unmatched source URL, empty reference or
zero overlap stops activation of the new draft. The comparison view separates
inferred usage and public descriptions, preserving alternative meanings.
The reference is a model extraction from a search result. Review its coverage,
edition, legal form and company-specific exceptions before approving.

During activation the host writes and verifies a separate, versioned Chart of
accounts spreadsheet in the company folder. The invoice Sheet and CSV still
wait for the first eligible invoice. The worker receives the approved snapshot
on each turn, including corrections. Each posting carries a decisions array in
output row order. The host checks account, counter, side and nonempty reasons
against the output. Reference-only codes are allowed and the agent flags
their column names and codes in the WhatsApp reply. The host checks the directory ID, parent and contents
again before publishing. Manual changes halt sync. Restore the original
directory or regenerate and approve a reviewed version. Existing skills
require a new analysis and activation to gain this feature. Regeneration
repeats research. Templates without account columns skip the directory.

## Receipt sync

A recorded bill goes directly to the company report and CSV without waiting
for WhatsApp confirmation. The worker lists uncertain fields in the reply
and leaves unsupported values blank. For an incomplete invoice, the agent
can send `partialRows` in exact header order and `uncertainFields` with the
missing field names. The host supplies serials and Drive links, checks row
width, allowed accounts, safe values and formula slots, and retains duplicate
and ownership checks. The regular builder handles complete invoices. A legacy
`needs_review` flag is informational and does not prevent sync. A correction
updates the existing entry using its original serial. The support bundle
ships these worker defaults for every account.

Configured groups use the [WhatsApp inbound guard](messenger-autoreply.md#whatsapp-inbound-replay-protection)
before downloading attachments. A preflight retry reuses the inbox file
referenced by the message claim. Delivery checks never compare image or
PDF contents, captions or timestamps. Legacy `receipts/.fingerprints`
files are ignored. Different IDs can submit identical files. Ledger-level
invoice checks and Drive synchronization remain independent.

The WhatsApp handler processes every recorded trailer. For the current attachment
it also checks the final ledger path if the reply omitted the trailer. Only
ledger-backed images and PDFs are eligible for recovery from inbox or recorded storage.
The host scans configured accounts at startup and every five minutes while
Cortex runs with Accountant access. Opening Accountant, reconnecting Google or
coming back online also triggers a pass for the selected account.

Manual and background work share a per-account queue and filesystem lock.
The account's `google-drive.json` stores the receipt path, content fingerprint,
reserved Drive ID, upload result and errors. Exact copies within a company reuse
the original file and ledger key. Different companies and accounts remain
independent. Rephotographed or recompressed images can have different bytes.
A retry checks the reserved file ID and the report identifier before writing.
A receipt counts as synced only after both Drive and Sheets succeed. A failed
report retries against the stored Drive URL. Unrecorded attachments stay local.

Verify with `node --test bot/accountant/receipt-sync.test.js` and
`bun test ./lib/accountant-google-direct.test.ts` for missing trailers,
concurrent retries, identical copies and lost Google acknowledgements.

Owners: Accountant modules/routes/components, `electron/accountant-main.js`,
`electron/accountant-preload.js`, Google report/sheet/drive stores and external
messenger runtime worker.

The dedicated window gets only its narrow handoff; it does not receive bot,
filesystem, browser or credential-value authority. Company conversation changes
must respect active reply ownership.

Verify: Accountant session/UI/config/Google sync verifiers, typecheck and real
account/group/report readback with a dedicated account.

## Company currency and account codes

Each company may set `currency` (ISO 4217, list in `bot/accountant/currencies.js`) in Accountant Settings or with the Accountant agent tools. It is stored as the optional `currency` column of `companies.csv`, written into the company `AGENTS.md` and into every turn: the agent uses it when a receipt prints no currency and never converts amounts itself (see Foreign currency).

With a template that has a chart of accounts, every ledger line must carry an account code, the closest definition when evidence is weak. The worker re-asks the agent once when a `partialRows` posting leaves it blank (`account_code_retry`, then `account_code_missing`), and the host refuses to sync such a line. A row where nothing is legible is the only exception.

## Company account code sheet

A company with an accounting template can set `accountCodesUrl` (CSV column
`account_codes_url`; Settings and the agent tools). The sheet holds one account
code and description per row; a header such as Code/Name, Konto/Bezeichnung or
Mã TK/Diễn giải is detected, otherwise columns A and B are used. It replaces the
public chart lookup: its accounts are authoritative for the account column, and
accounts seen only in the template history (bank, counter accounts) stay usable.
The sheet is read-only. It is read again when the company is saved or the
template analyzed; a changed sheet is activated on save without relearning the
template. Code: `lib/accountant-template/account-sheet.ts`; tests beside it.

A bill already in `ledger.csv` (same vendor, bill date, amount, currency and
invoice or receipt number) that arrives again as a new message is processed and
answered, but not booked a second time. This is an instruction to the agent
(`prompt.js`, `template.js`); message claiming itself stays by message ID only.

A failed receipt sync is retried twice (after 15s and 60s,
`receipt_drive_sync_retry` in `bot.log`) before `receipt_drive_sync_failed`;
**Sync receipts** in Settings retries it later by hand.

## Foreign currency

A bill whose printed currency differs from the company currency keeps its
amount and currency in `ledger.csv`. After the turn the bot (not the agent)
fetches the Swiss customs (BAZG) rate for the bill date; only the date is sent.
`bot/accountant/fx.js` computes the company-currency figure, cross-rating
through CHF when needed. With a report template, an internal agent turn writes
that figure into the posting as the company-currency amount (the original stays
the foreign amount) and appends `EUR 31.50 → CHF 29.38` to the posting text
(`Tx1`) before sync, and the posting remembers it under `fx`. Rows
still missing it are picked up on later turns, three at a time. The group reply
gets one `💱` line per conversion, or a `⚠️` line when no rate or figure could
be applied. A currency BAZG does not quote is warned about once, stays in the
report with an empty company-currency amount, and is not asked about again. Events: `exchange_rate_applied`, `exchange_rate_failed`,
`exchange_rate_unapplied`. A receipt with no amount is not converted.

## Receipts without an amount

With a report template, a ledger row with a blank amount is uploaded to Drive
but held out of the report: it counts as "need details", the agent asks for the
amount in the group, and the answer (which changes the ledger row) syncs it.
A row already in a report before this rule stays there until it is corrected.

## Receipt folders on Drive

A receipt image goes to the `year/month/day` folder of the date printed on the
bill (`bill_date` in the ledger), or of the file time when the bill has none.
Files already uploaded stay where they are.

## Bills recorded by an earlier version

- A company with no currency whose approved chart is Swiss (`country: CH`) is
  booked in CHF by the bot; a currency chosen in Settings always wins. The
  Settings field itself stays empty.
- On each turn the bot asks the agent to complete up to three older postings
  that lack an account or, on a two-line voucher, the counter account (once per
  posting and bot run). Exchange rates are then applied as usual. Postings of a
  replaced template version are left alone.
- **Auto-correct older records** (`auto_correct_old_records`, on by default;
  Accountant Settings or the agent tools) turns that off: the bot then completes
  and converts only the bills the current turn records or changes. A correction
  asked for in the group still applies. An older line without an account stays
  refused by sync, and a conversion that failed on an outage is not retried.

## The same bill twice within minutes

The agent marks an already-recorded bill with `[DUPLICATE receipt_file=…]`.
When that receipt arrived at most 10 minutes before and the new message has no
text, the bot sends nothing (`duplicate_reply_suppressed`). Later resends, and
photos sent with a question, are answered as before. This does not depend on how
WhatsApp split the delivery.

## What reaches the agent

- **Only mentions** (`respond_to_mentions`, on by default): every message that
  does not mention the bot is dropped before the agent, receipts and
  confirmations included (`unmentioned_ignored`). Off: all group messages are
  handled.
- A forgotten tag: quoting the earlier photo or PDF while mentioning the bot
  reads that attachment (`quoted_media_used`, `quoted.js`). The receipt keeps
  the original sender and time. Quoting a bill that is already saved points the
  agent at that file instead of storing it again (`quoted_receipt_known`).
- A photo or PDF identical to one answered in the last 10 minutes, with the same
  text, is dropped (`identical_media_ignored`). Different text goes through.
- For an HD photo the bot waits up to 5 seconds for the HD child and gives the
  agent that file (`hd_copy_used`); every photo without one waits those 5 seconds.
