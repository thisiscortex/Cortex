## When Core legacy code may be removed

Do not remove the bundled voice fallback or legacy CapForge installer, native
host, MCP route/script, packaging assertions, or state readers until the live
release ladder above passes. Before deletion, promote the final state migration
and rollback behavior into `docs/ARCHITECTURE.md`, `docs/INTERFACES.md`,
`docs/DATA_AND_STATE.md`, `docs/FEATURES.md`, and `docs/CODEBASE_MAP.md`.

The extraction is complete only when a clean packaged Cortex build contains no
CapForge product source/runtime and no local STT/TTS helper/model/profile,
text-only startup creates no related process, independent app/runtime updates
work without rebuilding Cortex, and the signed production install, rollback,
uninstall, microphone, playback, provider-tool, and idle-process proofs all
pass.
