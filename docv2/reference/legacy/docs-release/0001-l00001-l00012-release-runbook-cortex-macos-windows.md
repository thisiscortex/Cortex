# Release runbook (Cortex macOS + Windows)

This is an executable runbook for an agent (Codex, Claude) or a person. Run the
steps in order. Each step has the commands, what to **expect**, and when to
**stop**. There is one default flow; do not improvise another. The runbook
(§0–§10) comes first; reference material (§11–§16) comes after it.

Every command matches `release-macos-local.sh`, `release-windows-local.ps1`,
`release/windows-local-common.ps1`, `scripts/release-candidate.mjs` and
`scripts/release-preflight.mjs`. If this page and a script disagree, the script
wins; fix this page in the same change.

