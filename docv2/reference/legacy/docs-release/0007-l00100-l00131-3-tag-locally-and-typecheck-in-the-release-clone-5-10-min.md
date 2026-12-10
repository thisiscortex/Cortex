## §3 Tag locally and typecheck in the release clone (5–10 min)

First release on this Mac only — create the clone and its `.env.local`:

```bash
git clone -q <repo-root> <release-clone>
grep '^SENTRY_AUTH_TOKEN_CORTEX=' <repo-root>/.env.local \
  > <release-clone>/.env.local
```

(It must be a real clone: the script needs a `.git` directory, so a worktree
does not work.)

Every release:

```bash
cd <repo-root>
git tag cortex-vX.Y.Z origin/main
cd <release-clone>
git fetch -q --force --tags origin
git checkout --detach cortex-vX.Y.Z
git status --short --untracked-files=no
PYAUTOGUI_PYTHON=/nonexistent bun install --frozen-lockfile
bunx tsc --noEmit
```

- **Expect:** `git status` prints nothing; `bunx tsc --noEmit` exits 0 with no
  output.
- **If the typecheck fails:** the tag is still local only. Run
  `git tag -d cortex-vX.Y.Z` in the main checkout, report the first errors to
  the owner, and stop. The fix goes on `main`; then restart at §1.

