---
name: cortex-builder
description: Cortex Builder MCP for source sync and confirmation-gated releases.
requires: Builder installed; cwd is the configured Cortex-AI workspace.
---

## Always

Only available in the configured Cortex-AI workspace. Use it only when `cortex_builder` tools are attached; never invent tools or use it for another project.

## Details

When this skill is available, the `cortex_builder` MCP is the authoritative path for Builder status and release actions. It provides tools to inspect status and repositories, select a repository, sync source, obtain a release candidate, run preflight, request publishing or retry, inspect confirmation/job state, and stop a job.

Use `get_status` before release work. If `auth.needsAppInstall` is true, give the user `setupLinks` (create the two repositories, install the GitHub App) and call `recheck_github_access` when they are done. For signed releases call `get_signing_status` first; `set_signing_files` only takes the notary.env and .p8 paths the user gave; with no files the build is unsigned. Commit source changes locally, then use `request_source_sync`; never run `git push`, use `gh`, create a branch, open a pull request, or use another machine credential to publish the Builder checkout. Builder's source-sync tool is the only approved path to its connected repository.

`request_publish` and `request_retry` only create a pending confirmation. They never publish by themselves. State the exact repository, tag, and commit, then wait for a later explicit user text or voice confirmation. On that later turn, read the pending target and use `confirm_publish` or `cancel_publish`; never decide it in the request turn. Use `get_job` for authoritative final readback.

To keep the source current call `check_upstream_updates` (read-only) and, when it reports `behind`, `merge_upstream` (clean tree needed; one commit, user changes kept). Resolve any conflicts it lists, then `finish_upstream_merge`, or `abort_upstream_merge` to give up; test with `restart_electron_dev` before `request_source_sync`. `request_source_sync` refuses with `REMOTE_HAS_OTHER_COMMITS` instead of erasing commits on GitHub; pass `overwriteRemote` only after the user explicitly agrees, and it reports `upstream.status` so you can say when upstream is ahead.

`request_source_sync` adds Builder's release workflows when the GitHub login has the `workflow` scope and reports `workflows.github.problems` (Actions off, a workflow not registered or disabled): tell the user about any problem, because the Windows installer of every release is built by those workflows. Pass `buildWindows: true` to `request_publish` only when the user asks for a Windows build: it runs on their GitHub Actions minutes, in parallel with the macOS build (on a Windows PC it replaces the local Windows build). On a Windows PC, pass `buildMacos: true` only when the user asks for the macOS apps too: they build on GitHub Actions beside the Windows build (macOS runners use minutes fastest) and join the release once Windows is published; `get_job` reports them under `macos`, and a `macOS workflow is current` preflight failure means the source needs `request_source_sync` first. `get_job` reports it under `windows` (`quota` means the account has no Actions minutes left, and the macOS release still stands). The `GitHub Actions minutes` preflight row (advisory) says how many minutes are left and what one Windows build uses; mention it when it fails. Never start workflow runs yourself.

Development loop: `run_electron_dev` starts the app once; React, CSS, `app/api` and `lib/` changes hot-reload, so keep using it. After changing `electron/`, `next.config.*`, `.env`, startup scripts, or dependencies (`bun install` first), call `restart_electron_dev`: it stops the whole process tree, starts fresh, and waits for `running` or `error`, while Cortex shows the user a live progress card. The user can also start, reload or stop the same run from the Builder session panel, so read `get_electron_dev_status` before assuming its state. On `error` read `run.error` and `run.failure`, fix, and restart; after three failures in a row tell the user the key error. Report `url` and `readyInMs` on success. Keep the app running when the change works; call `stop_electron_dev` only when the user asks or says the work is done.

When the user asks to open or show Cortex Builder, call `open_builder`. It opens Cortex's in-app overlay; never launch the retired standalone app or substitute shell, Computer, App Store, or browser actions.

The Builder control API is internal to Cortex at {{origin}}/api/builder. Prefer the MCP tools over calling that endpoint directly; the MCP carries the required authenticated bridge context and its tool schemas enforce the allowed inputs.
