## Releasing from Cortex Builder

Builder releases both runtimes through the same job (sync → preflight → build →
check → publish); the project's runtime is read from the folder (`src-tauri/`
means Tauri, anything else Electron). Both publish the same assets:
`<slug>-<version>-mac-<arch>.dmg`, `<slug>-<version>-win-x64.exe`, the install
scripts and, optionally, the App Store package (`.app.tar.gz` per architecture).

| | Electron | Tauri |
| --- | --- | --- |
| Managed files (rewritten on sync) | `electron-builder.cortex.cjs`, `electron/cortex-cli.cjs`, vendored CLI SDK, workflow, `appstore/` | `scripts/cortex-tauri-dist.cjs`, workflow, `appstore/` |
| Scaffolded for plain HTML | `electron/`, `scripts/cortex-build.cjs` | nothing (a Tauri project is native source already) |
| `package.json` | gains `dist:mac`/`dist:win`, `electron-builder` | gains `dist:mac`/`dist:win` only |
| Output dir | `dist-electron/` | `dist-tauri/` (apps in `mac-arm64/`, `mac/`) |
| Toolchain | Bun | Bun + `rustup` with Rust 1.92.0 (the Rust target of the other Mac architecture is added during the build) |
| Windows | electron-builder NSIS on `windows-latest` | `tauri build --bundles nsis` on `windows-latest` (`dtolnay/rust-toolchain@1.92.0`) |
| Post-build check | package contents (`app.asar`) + start with a debugging port and require a window that shows content | built `dist/` entry and its assets + start with a throwaway home and require a window of usable size that stays open |
| AI | vendored CLI SDK (`window.miniAppCli`) | none: `window.cortexApp` does not exist in Tauri, so the CLI SDK is not added |

`cortex-tauri-dist.cjs` runs `cortex:build`, overlays the release identity on
`tauri.conf.json` (product name, version from the tag, `app.cortex.miniapp.<slug>`,
empty build hooks, a default window when the project has none, and the icon
Builder drew unless the project ships `icon.icns` and `icon.ico`), builds with
`--locked`, ad-hoc signs (or Developer ID signs, notarizes and staples when the
release is signed), and wraps the app in a DMG. The Developer ID/notarization
path was verified live (Accepted by Apple for the app and the DMG, stapled, Gatekeeper
"Notarized Developer ID"); the hermetic verifier does not cover it.

A system webview has no debugging port, so the Tauri post-build check cannot
read what the window shows; it proves the frontend bundle is complete and that
the app opens a window and survives its first seconds.

