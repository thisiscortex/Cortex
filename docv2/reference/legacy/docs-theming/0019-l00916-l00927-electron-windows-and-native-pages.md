### Electron windows and native pages

The main `BrowserWindow` background and standalone macro HUD/native browser
content have their own HTML/Electron styling. They do not automatically inherit
the renderer's root variables. Treat them as separate consumers when changing
the visual system.

The main window uses a fixed `#111111` creation background before the renderer
paints. The macro HUD is intentionally a fixed dark glass
surface with macOS-style red/blue/green/orange state colors and does not follow
`cortex.theme`. Native web pages and extension content own their own themes.

