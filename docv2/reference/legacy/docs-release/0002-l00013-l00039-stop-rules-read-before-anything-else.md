## STOP RULES (read before anything else)

Stop and ask the owner, **before any long build**, when:

1. `bun run release:preflight` prints any `FAIL` (missing Sentry token unless
   the owner explicitly requested `CORTEX_RELEASE_SKIP_SENTRY=1`, signing
   material, Developer ID, `gh` auth, a used tag or release, wrong Bun).
2. The owner did not say which version to release and the next number is not
   obvious (§1 prints the highest pushed tag).
3. Nobody can run the Windows step now (§5b). A Cortex release needs both
   platforms; do not start macOS alone without the owner's OK.
4. Any step's output differs from its **expect** line.

Never, unless the owner explicitly asked for it in this conversation:

- run build-only (`CORTEX_BUILD_ONLY=1`, `--arch`, `-BuildOnly`) — it publishes
  nothing, and on macOS it must be redone as a full 20+ minute build;
- move, delete, reuse or retry a pushed tag that has a release (take the next
  version);
- publish, rename, edit or delete a release or draft by hand;
- read, print, copy or ask for secret values in chat (tokens, passwords).

Git: the owner's request to release authorizes exactly the git operations in
this runbook (the release clone `../cortex-release`, the Windows checkout, and
creating and pushing the tag). In the shared main checkout never check out,
pull, stash or switch branches (AGENTS.md branch policy).

