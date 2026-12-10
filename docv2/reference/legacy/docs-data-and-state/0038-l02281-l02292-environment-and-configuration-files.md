## Environment and configuration files

Packaged Electron reads configuration from `~/.cortex-ai-sessions.env` so
Finder/Start-menu launches do not depend on an interactive shell. Development
Electron reads only the running checkout's `.env`; the dev launcher gives that
same state root to Next. Explicit process environment variables retain
precedence in both modes.

Environment overrides are grouped below. Platform variables such as `HOME`,
`APPDATA`, `LOCALAPPDATA`, `PROGRAMFILES`, `PATH`, `SHELL`, `COMSPEC`, and the
XDG directories are standard OS inputs rather than Cortex configuration.

