## Windows Installed Apps verification — 2026-11-30

On Windows 11 x64, the source Cortex Development profile at `ccd98b94` plus
the Windows launcher/Markdown changes passed `verify:installed-apps` (15 native
tests), the Windows Electron shortcut round trip, `verify:visualize`,
`verify:file-preview`, typecheck and a production Next build. The mounted
Markdown benchmark passed its unchanged 8 ms p95 threshold at 6.5 ms. A separate
product-platform run retained an unrelated macOS signing-source assertion
failure (39/40 native tests); neither the signing script nor its test was edited.

Physical Computer Use with a disposable downloaded HTML app proved update
v1→v2, level-1 preload isolation, level-2 bridge after a human-approved grant
and reopen, downloaded level-3 refusal, same-process reopen state, native
shortcut launch/relaunch, singleton reuse, uninstall cancellation and standalone
process exit. This is partial source-runtime evidence, not release qualification:

- Opening the same app from the workspace and its shortcut showed different
  localStorage counters (3 vs 0). Their Chromium profiles are distinct.
- A standalone counter changed to 1 returned to 0 after full process exit and
  relaunch, including a repeat with over 30 seconds before normal Alt+F4 close.
  The persistence cause remains unresolved.
- The launcher currently creates Start Menu entries, not Desktop shortcuts.
- Human-operated revoke/denial and actual uninstall cleanup remain pending;
  cancellation is not proof of successful uninstall. Provider-authored physical
  installation was blocked by the provider's file-write policy. Packaged
  cold-open, authenticated inference and physical macOS were not tested.

Local evidence is under `%TEMP%/installed-apps-windows-qa-20261130-be3b8d1a/`:
`UI-RETEST-20261130.txt`, raw command logs and Computer Use screenshots 11–30.
In particular, screenshots 21/22 compare entrypoints and 27/28 show the
standalone persistence failure. Keep these failures visible when continuing QA;
passing fixture verifiers does not close the physical gates.

