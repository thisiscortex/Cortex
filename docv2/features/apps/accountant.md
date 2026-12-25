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
before downloading attachments. For messages with stable IDs, the company
also indexes new images and PDFs by SHA-256 under `receipts/.fingerprints`.
An exact resend of an archived file with no caption or the original caption
is skipped. A different caption can ask a question or request a correction
against the existing record. If the file is still in the inbox, reuse that
path. A missing indexed file requires reconciliation. The index covers newly
received bytes only. Re-encoded images can differ and still need invoice-level
checks. The ledger and Drive sync retain their independent retry behavior.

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
