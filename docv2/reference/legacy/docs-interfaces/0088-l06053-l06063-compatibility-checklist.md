## Compatibility checklist

For any interface change:

1. Search for all producers and consumers, including Electron and Python helpers.
2. Prefer additive fields and commands; migrations must tolerate old persisted data.
3. Keep provider-neutral stream semantics consistent across engines.
4. Validate local file paths, URLs, and IPC arguments at the trust boundary.
5. Update `FEATURES.md` if user-visible behavior changed and `DATA_AND_STATE.md` if persistence changed.
6. Run the focused verification command documented in `DEVELOPMENT.md`.

