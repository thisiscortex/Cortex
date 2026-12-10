# Session metadata and working directories

Cortex records session directory metadata below
`STATE_DIR/session-metadata/`. `STATE_DIR` is the app's configured state/support
directory in packaged Electron and the configured checkout state directory in
development. This store is private runtime data, excluded from Git, Next
standalone tracing and release packaging.

