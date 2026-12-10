## Other documentation and authority

- [REA dependency installation](../plans/rea-dependency-autoinstall/README.md)
  describes task-scoped environment/tool installation and its
  [actual development verification](../plans/rea-dependency-autoinstall/VERIFICATION.md).
  Platform/release gates remain distinct from successful source and dev tests.

- [iOS Simulator](../plans/ios-simulator/README.md) records the embedded
  CoreSimulator pane, packaged AXe supply chain, turn-scoped agent tools,
  verification evidence and remaining build/run automation rollout.
- [Mobile Emulator](../plans/mobile-emulator/README.md) records macOS iOS/Android
  selection, the Windows-x64 Android backend, Gradle/ADB trust boundaries and
  physical release gates.

- [Cortex Design](../plans/cortex-design/README.md) links the app-owned 0.1.1
  implementation, live AG-UI verification and remaining design roadmap.
  Runtime/API/state documentation belongs to
  [thisiscortex/cortex-design](https://github.com/thisiscortex/cortex-design);
  the hosted App Store download is pending the maintainer's registry signature.
- `NEW_APP_PLAYBOOK.md` and `NEW_APP_WALKTHROUGH.md` are the required
  manifest-app integration and release references for new App Store products,
  and `NEW_APP_ICON.md` covers the store icon each of them ships with.
- `MINIAPP_NATIVE_LAYOUT.md` is the canonical Bun/package/script/layout contract
  for provider-authored Electron and Tauri Mini Apps.
- `APPSTORE_FINANCE_APPS.md` records the external Vibe-Trading integration
  boundaries, source pin and release status.

- `README.md` is the installation and public-facing quick start. It is not a
  complete engineering reference.
- `HANDOFF.md` captures detailed context around recent chat rendering and the
  native browser. Its invariants remain useful, but newer maintained facts
  belong in `docs/`.
- `scripts/computer-mcp/README.md` is the operator reference for that standalone
  MCP server; `scripts/obsidian-skills/README.md` covers the vendored Obsidian
  skills and how to update them.
- `plans/` contains feature investigations, alternatives, rollout plans, and
  historical verification notes. A plan may be partially implemented or stale;
  check code and the maintained docs before relying on it.

