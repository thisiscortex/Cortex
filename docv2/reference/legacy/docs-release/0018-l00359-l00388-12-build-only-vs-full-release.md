## §12 Build-only vs full release

| | Full release (default) | Build-only |
| --- | --- | --- |
| macOS | `./release-macos-local.sh <tag>` | `CORTEX_BUILD_ONLY=1 ./release-macos-local.sh <tag>`, or any `--arch arm64\|x64` run |
| Windows | `.\release-windows-local.ps1 <tag> -TargetArch x64` | `... -BuildOnly` |
| Opens/joins the draft | yes, before building | **no**; no GitHub access |
| Sentry token | required; source maps uploaded | optional; uploaded only if present |
| macOS DMG + notarization | built and uploaded | **not built** (exits after zipping apps) |
| macOS `support.tar.gz` | built and uploaded | not built |
| Publishes | yes, when the last platform finishes | never |

- **macOS has no publish-only.** Publishing after a macOS build-only run means
  the full script again: a complete rebuild (20+ min) with DMG and
  notarization. Nothing is reused.
- **Windows has `-PublishOnly`.** It skips install/build, re-runs the packaged
  gates on the existing `dist-electron/win-unpacked`, zip, support bundle,
  checksum file and EXE, then joins the draft, uploads and finalizes. It needs
  that build output in the same checkout at the same tag, and it does not
  upload source maps (a `-BuildOnly` build uploads them only if the token was
  present).

Early exits: `A Sentry token is required` → token missing (STOP rule 1).
`Signed DMG requires a signing folder` / `Signed DMG requires notarization` →
`~/signing` incomplete. `HEAD must point at` → wrong checkout state; redo §3.
`tracked working tree is not clean` → release clone edited; inspect
`git -C <release-clone> status`. `already published with
macos assets; use a new tag` → version used; new version. `made from another
commit` → §13.

