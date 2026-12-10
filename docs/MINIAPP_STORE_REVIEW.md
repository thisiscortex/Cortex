# Mini app: from submission to appearing on the App Store

Marking a row `approved` in the Google Sheet does **not** put the app on the
store. The sheet only tracks the submission and reports its status to the
submitter. The app appears only after the review team adds it to the registry and
listing in the `thisiscortex` repo and deploys.

## Overview

```
Builder (Sync → Release with App Store package → Run Store check → Submit)
  → thisiscortex /api/app-submissions
  → Google Sheet, tab "App Store submissions" (Status = pending)
  → review team: re-check the release → edit registry + listing → sign → deploy
  → the app appears on the App Store in Cortex
  → review team sets Status = published
```

## 1. Submitter side (Cortex Builder)

macOS only for now.

1. **Sync:** Builder writes the App Store source into the mini app's `appstore/`
   folder.
2. **Set up release:** turn on **Cortex App Store package**.
3. **Publish:** the release must be on a **public** GitHub repo. Builder does not
   change the repo's visibility itself.
4. **Run Store check:** re-downloads the published files, checks their
   structure, trial-installs both architectures, trial-opens the build for this
   machine, and checks that the app id is still free.
5. **Submit:** enabled only when the latest release has passed the check. The
   submission pins exactly that version.

An ad-hoc signed app can still be submitted, with a note that Apple has not
verified the publisher.

## 2. In the Google Sheet

The "Cortex Submit App Review" sheet has two tabs:

| Tab | Contains |
|---|---|
| `Submissions` | Cortex release submissions |
| `App Store submissions` | Mini app submissions for the App Store |

**Status** column: `pending`, `approved`, `rejected`, `published`, `canceled`.
`canceled` is set automatically when the submitter resubmits. **Review notes**
are shown to the submitter in Builder, so write the reason when rejecting.

## 3. Review the release

Run in the Cortex repo, taking the values from the columns of the same name on the
`App Store submissions` tab:

```bash
bun run review:miniapp-store \
  --release-url "<Store release>" \
  --package-sha256 "<Package SHA-256>" \
  --manifest-sha256 "<Manifest SHA-256>" \
  --tagline "<Tagline>" \
  --short-description "<Short description>" \
  --category "<Category>" \
  --description "<Description>" \
  > /tmp/miniapp-review.json
```

The script re-downloads every file from GitHub and checks from scratch. The check
results print to the screen, and `/tmp/miniapp-review.json` holds the
`registryEntry` and the `listing`. If the release was changed after submission,
the script refuses: ask the submitter to resubmit.

> **Warning:** the script **trial-opens the app on the reviewer's machine**, that
> is, it runs a stranger's code outside a sandbox. Read the source in the repo
> first, or run it on a test machine or account.

Failed: set Status = `rejected`, write the reason in Review notes and stop here.

Passed: you may set Status = `approved` and continue.

## 4. Add the app to thisiscortex

`git pull` first, then edit:

| File | What to do |
|---|---|
| `data/appstore-registry.unsigned.json` | Add the `registryEntry` to `packages`, update `generatedAt` |
| `data/listings.json` | Add the `listing`. Insert by hand; do not rewrite the whole file with `JSON.stringify` |
| `scripts/verify-appstore-registry-route.ts` | Add one assert for the new app, the way the other apps do |

The registry decides which file the app installs from (pinned version and
SHA-256). The listing decides how the app card looks.

## 5. Sign, verify, deploy

In the `thisiscortex` repo. The private key file must have mode `600` and must not
be committed.

```bash
APP_STORE_REGISTRY_PRIVATE_KEY=cortex-registry-2026.pem bun run sign:appstore-registry
```

```bash
bun run verify:appstore-registry
```

```bash
bun run build
```

Then commit **both registry files** together with `listings.json` and the verify
file, and push. Vercel deploys automatically.

- **Never edit** `data/appstore-registry.json` (the signed file) by hand. One
  signature covers every app; a bad signature means **no app can be installed**.
- If someone else just published, do not merge the signed file: take the latest
  version, re-apply your change to the unsigned file and sign again.

## 6. Confirm and close the submission

1. Check that the app appears in `https://www.thisiscortex.com/api/listings` and
   `https://www.thisiscortex.com/api/appstore/registry/v1`.
2. Open the App Store in Cortex, install, open and uninstall the app.
3. Change Status in the sheet to `published`.

Uninstalling an app from the machine stops the app and keeps its data.

## 7. Updating a version

The registry pins exactly one version, so **every new version must be submitted
and reviewed again**. When approving: replace the old registry entry (do not add a
duplicate id), update `latestVersion` in the listing, then repeat steps 5 and 6.

## 8. When editing the sheet's Apps Script

Source: `thisiscortex/scripts/google-apps-script/app-submissions.gs`. Pushing to
git does **not** update the running script.

1. Open the sheet → Extensions → Apps Script, paste over `Code.gs`, save.
2. Deploy → **Manage deployments** → choose the deployment the website calls (the
   URL in `lib/api/app-submissions.ts`) → pencil → Version: **New version** →
   Deploy. Do not use "New deployment" because it creates a different URL.
3. Submit a test entry and check the data lands in the right tab and columns.

Columns are written by position: a tab that already has data only gets new
columns added at the end.

## Current status (2026-12-04)

| Part | Status |
|---|---|
| Website accepting submissions with store information | Pushed and deployed (`e4f70ba`) |
| Apps Script with its own tab | Deployed and received a test submission; pushed (`73dd2e9`) |
| Mini app submission feature and review script in Cortex | Committed, **not pushed, not released** |
| Review → sign → appears on store → install | Passed with a local test registry, **not done on production** |
| Installing a mini app with the currently released Cortex | **Not tried** (per the code, the listing requires App API 1.17 or later) |
| Developer ID signing and notarization | **Not tried**, only ad-hoc was tried |

Users can only submit a mini app once a new Cortex build containing this feature
ships. "Cortex Store Tally" is a test app and is not put on production.
