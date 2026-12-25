# Accountant

Accountant manages company-specific WhatsApp accounting workflows, Google
Sheets/Drive/report receipts, shared instructions and a dedicated management
window. Setup validates the complete plan before one explicit apply operation.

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

## Receipt sync

The WhatsApp handler processes every recorded trailer. For the current attachment
it also checks the final ledger path if the reply omitted the trailer. Only
ledger-backed images are eligible for recovery from inbox or recorded storage.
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
