## Integrated macOS toolbar smoke

Run `bun run verify:integrated-titlebar` on a
macOS display. The isolated fixture uses production window options, preload,
appearance script and CSS with representative toolbar markup; it checks native
button position, launch marker, both themes, three font scales, two widths,
native button input, hidden-sidebar safe area and non-workspace route inset.
It neither opens provider sessions nor qualifies the complete packaged workspace.
Optional `CORTEX_TITLEBAR_SCREENSHOT=/absolute/path.png` captures the web content
(native traffic lights are outside Electron's `capturePage` image).

Set `CORTEX_TITLEBAR_ORIGIN=http://127.0.0.1:<dev-port>` on macOS to verify the
hydrated Next workspace against an existing local server instead of the static
fixture. This uses an isolated Electron browser profile, checks the marker after
hydration/reload, 12 toolbar overlap states and the real sidebar hide button.
It does not send provider turns. The static fixture cannot catch root-hydration
marker loss; use the live mode for changes to the appearance initialization.

