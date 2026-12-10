# Quick terminal

Quick terminal is an Electron-owned PTY surfaced in the session workbench. Its
cwd and ownership follow the active workbench/session; renderer text is not a
shell capability and hidden tabs must not steal input/focus.

Owners: `components/QuickTerminal.tsx`, terminal components,
`electron/terminal-main.js`, preload terminal namespace and workbench registry.

Verify: Electron syntax, dev/packaged PTY smoke, cwd/adoption/focus/close and
process cleanup across session navigation.
