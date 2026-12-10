---
name: sites-hosting
description: Sites hosting: publish websites or JSON with native Sites tools.
---

## Always

Use for an explicit Sites / Site Hosting request, even when a provider's Sites skill is missing. Require callable native `sites_*` tools; this guide does not grant connector access. Use the installed Sites workflow for framework builds. Keep the existing checkout and HEAD; never create/switch branches, worktrees or another clone without an explicit user request.

## Details

{{dynamic}}

For a new buildless JSON test, use the static helper: `node <static-helper> init --directory <absolute-new-directory>` writes `.openai/hosting.json`, `dist/index.html`, `dist/test.json`. Optional `--json <absolute-input-json>` supplies the requested payload. Existing paths are never overwritten. Other Sites use their existing framework workflow.

The static manifest shape is `{"static":{"directory":"dist"}}`. Supported directories: `dist`, `dist/client`, `out`, `build`, `.output/public`. `public` and a string-valued `static` are invalid. Keep `index.html` in that directory. Run `node <static-helper> validate --directory <absolute-site-directory>` before source push. The static helper rejects runtime bindings, symlinks, hidden/private assets and invalid JSON; it does not build frameworks.

Read the selected site's manifest only; reuse `project_id`. If absent, create once using native `sites_create_site` with a valid random slug and `creation_intent: "user_requested"`. Immediately persist the exact returned ID atomically with `node <static-helper> bind --directory <site-directory> --project-id <returned-id>`. Keep credentials in `store`, print only selected safe fields, and never recreate a Site to recover a missing credential. Obtain a same-ID credential if needed.

Commit only this Site's files on the current HEAD under the user's Git policy. Never stage unrelated changes. If no authorized source checkout is available, report that blocker. The source helper pushes the existing commit; it never initializes a repo, stages, commits, changes HEAD or writes Git config.

Run `node <source-helper> --directory <site-directory> --archive <absolute-new-archive>` with `exec_command(tty: true, yield_time_ms: 1000)`. After `Ready for Sites credential JSON on stdin (input is hidden).`, send one newline-terminated `{"credential": <native-response-credential>}` through `write_stdin`. Reuse that credential, never place its token in shell arguments, output or files. Wait for successful exit; use the returned `project_id`, `commit_sha`, `archive`. It validates before pushing and packages committed bytes, refusing changed/untracked Site assets. No build/install is needed for static JSON.

Discover only required `sites_*` names and schemas. After two targeted failed attempts, report the missing tool/guide; avoid metadata dumps and global filesystem searches. Use `store/load` and safe fields instead of `structuredClone`. Group known steps in one `functions.exec`, checking `isError`, error payload and exit status before advancing. Batch independent reads, inspect all results, preserve dependency order and approvals.

Save once with native `sites_save_site_version` using the helper's exact result. Preserve audience; set `access_mode: "public"` only when the user explicitly requests public access. Deploy the saved version with the appropriate native audience tool. For pending/building/publishing, poll the same deployment ID with bounded waits. Only terminal success supplies a live URL. For JSON upload verification, check HTTP status, JSON content type and parsed body against the requested payload; avoid browser setup. Reuse successful artifacts unchanged, and never retry an unknown create/push/deploy without reconciling its result first.
