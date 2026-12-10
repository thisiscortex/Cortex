### §5b Windows handoff (send now)

How to reach the Windows PC `WINDOWS-PC`: the repository documents no remote
control. The owner's Mac has an SSH alias `windows` in `~/.ssh/config`, but it
is not verified for release use (it timed out when this page was written) and
the PC's checkout path is not recorded here. **Default:** send the block below
to the owner (or to an agent running on that PC) and ask them to run it now.
Once the owner confirms a working remote path and checkout, record both here.

Fill in `X.Y.Z` and `<SHA>` and send verbatim:

````text
Cortex release cortex-vX.Y.Z — Windows step, please start now (macOS is already building).
Tag: cortex-vX.Y.Z   Commit: <SHA>
In PowerShell, in the Cortex checkout on WINDOWS-PC:

git checkout main
git pull --ff-only
git fetch --tags --force
git checkout --detach cortex-vX.Y.Z
git rev-parse HEAD                          # must print <SHA>
git status --short --untracked-files=no     # must print nothing (an unstaged version.json stamp is tolerated)
pwsh -NoProfile -File .\release-windows-local.ps1 cortex-vX.Y.Z -TargetArch x64
(if scripts are blocked: powershell -NoProfile -ExecutionPolicy Bypass -File .\release-windows-local.ps1 cortex-vX.Y.Z -TargetArch x64)

Within a few minutes it must print "CORTEX_BUILDER_PHASE=Opening release candidate".
If it does not, stop it: the checkout has an old script that publishes directly.
Needs: Node >=22.12 <23, bun 1.3.14, .NET 8 SDK, Developer Mode (or elevated shell),
a GitHub credential, and SENTRY_AUTH_TOKEN_CORTEX=<token> in that checkout's .env.local.

If the owner explicitly requested no Sentry source-map upload, set
`$env:CORTEX_RELEASE_SKIP_SENTRY='1'` before the release command.

When it ends, send back:
1. the last 15 lines (including the CORTEX_BUILDER_RESULT line, or the error);
2. the output of:
   git rev-parse HEAD
   Get-FileHash .\Cortex-win-x64.zip, '.\dist-win\Cortex AI Installer.exe' -Algorithm SHA256 | Format-Table Hash, Path
If it failed during upload, do not rebuild; tell me and I will send the -PublishOnly command.
````

- **Expect back:** `CORTEX_BUILDER_RESULT` with the same `commit` SHA and either
  `"published":true` or `"published":false,"waitingFor":["macos"]`.
- **Cross-check the hashes** against the checksums Windows declared on the
  release (`Cortex-win-x64.zip` and `Cortex-Installer.exe` must match,
  lower-cased):
  `gh release download cortex-vX.Y.Z --repo thisiscortex/cortex-ai-sessions-dist -p installer-artifacts.json -O -`

