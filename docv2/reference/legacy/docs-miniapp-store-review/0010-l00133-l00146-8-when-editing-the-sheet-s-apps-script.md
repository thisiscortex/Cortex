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

