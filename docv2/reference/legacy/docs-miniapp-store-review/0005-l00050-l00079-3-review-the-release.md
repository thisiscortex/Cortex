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

