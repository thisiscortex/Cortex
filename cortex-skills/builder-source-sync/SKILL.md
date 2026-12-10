---
name: builder-source-sync
description: Inspect Builder repository state, select an authorized repository, commit project changes, and synchronize source through Builder's GitHub connection.
---

## Always

Never run `git push`, `gh`, or use a stored machine credential to reach GitHub from a Builder turn. Local Git inspection and commits are allowed; all network synchronization must use `request_source_sync` through `cortex_builder`.

## Details

Call `get_status` before repository work. If no repository is selected, call `list_repositories`, present or use the user's exact authorized choice, then call `select_repository`.

Inspect and change the validated working directory. Commit the requested local changes before synchronization. Preserve unrelated user changes and never reset or clean a user-owned Develop checkout.

Call `request_source_sync` once the intended commit is ready. Treat its returned pushed commit and release candidate as authoritative readback. Do not claim synchronization from local Git state alone.

After synchronization, use the returned candidate for preflight or release work; do not recompute or substitute a different commit silently.
