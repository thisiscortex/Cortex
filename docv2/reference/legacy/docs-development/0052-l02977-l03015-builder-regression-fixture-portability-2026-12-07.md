### Builder regression fixture portability — 2026-12-07

The five remaining Builder verifier failures were reproduced and corrected in
the verifiers, without changing runtime code. App Store fixtures now initialize
a real Git checkout instead of an empty `.git`, and follow the repository
picker's extracted empty-state owner. Secret/submission assertions use the
private-state validator: exact POSIX `0600` on macOS, effective user/SYSTEM-only
ACL readback on Windows. The independent private-state ACL verifier also passed.

Windows cloud fixtures now put a native `curl.exe` stand-in on a semicolon-
separated PATH. They exercise the same config-only token, download/upload,
retry, cancellation and asset-selection assertions as the existing macOS shell
fixtures; the latter remain unchanged. Branding uses `fileURLToPath`, portable
SHA256 and a valid Windows PNG fixture. Its assertions retain macOS resampling
to 1024 and ICNS regeneration, while explicitly checking Windows preserves PNG
bytes and the existing Mac icon. Route denial and identity checks still run.

Before fixture edits, Computer Use reopened the existing production-profile
isolated package through its normal entry and the installed App Store Builder.
The new-app Windows description, Counter release controls/repository picker
and all 17 physical preflight checks passed. The app was closed afterward.
No runtime rebuild was needed for test-only edits; the preceding production
build/package checks remain applicable to identical runtime bytes. Physical
macOS execution and actual cloud publication remain separate, unperformed
proof; inactive Builder Pass still prevents publication in this QA profile.
Evidence, red/green commands, final matrix and source preservation hashes are
under `%LOCALAPPDATA%/CortexQA/Builder-20261207/builder-regression-followup/`.
All eleven focused Builder/dev gates, typecheck, the private-state verifier,
ten Mac contract tests and twelve recipe comparisons passed. Final diff check
was clean, with no task-owned app/worker or QA listener remaining.

Before pushing, latest main's SDK externalization, preview and entry-authorship
updates merged without conflicts. The new inline-writer fixture normalizes
host path separators before comparing portable relative names; all detection
assertions remain intact. Installed Apps and Mac contract tests are also run
against an exported Git index. Builder packaging's historical `git show`
fixture needs checkout history, so its integration rerun uses the real checkout
with identical committed source rather than the Git-less export.

