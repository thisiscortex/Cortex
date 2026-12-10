### Product state root

The Windows graphical installer derives `%LOCALAPPDATA%\Programs\<product>`
and default support state from its embedded profile. `CORTEX_INSTALL_CONFIG`
selects the reviewed setup's env file: `~/.cortex-ai-sessions-w3i.env` for W3I
and `~/.cortex-ai-sessions.env` for Cortex. Graphical public installs remove
inherited GitHub developer tokens; authenticated CLI installs retain their
existing override interface. Embedded payload resources are staged under a
generated `cortex-installer-payload-<guid>` temporary directory and cleaned on
finish/close. Build receipts, outputs and fixture directories are generated
files, not application state.

