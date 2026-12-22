# Theme, accessibility and layout

Theme tokens, font scale, reduced motion, responsive layout and special native/
canvas/xterm/WebGL consumers must remain consistent across dark/light modes and
surfaces. Feature CSS belongs beside focused components; global tokens/layout
stay in the root theme owner.

Owners: `app/globals.css`, `app/layout.tsx`, theme state, co-located component
modules and special renderer color adapters.

Verify: both themes, all font scales, reduced motion, keyboard/focus/accessibility
and narrow-window layouts in real UI. Typecheck/build for structural changes.

## Native startup surface

The Electron workspace is created hidden and becomes visible only after its
first renderer frame is ready. During cold startup, a small sandboxed native
surface shows the active product name and an indeterminate progress mark. This
keeps older Windows machines from exposing the workspace's dark background as
a long black screen while native bridges, the bundled server and hydration are
still starting. The startup surface has no preload, renderer Node access or
remote content, and release-smoke launches remain fully hidden. Electron logs
`electron-ready`, `server-started`, `server-ready` and `workspace-visible`
milestones with elapsed milliseconds so physical-machine regressions can be
localized without adding persistent state.
The readiness probe accepts only a successful or redirect response. A local
server error keeps the startup surface open in an explicit failure state rather
than revealing a black or HTTP-error workspace.

## Display language

The renderer and Electron main process share the English, Vietnamese and
French catalogs in `messages/`. The root provider in `app/layout.tsx` uses
`i18n/request.ts`. Shared button, tooltip and accessibility text lives in
`interfaceLabels`. Feature-specific copy stays in the owning namespace.
Appearance reads the active locale from the provider and tracks only a pending
selection while saving. Include the translator in dependencies for callbacks,
effects and memoized values that use it.
Translate labels at render time. Keep command names, protocol values, filenames,
confirmation tokens and user content unchanged. Preserve ICU argument names
across locales and use plural forms where the language needs them.

`electron/app-locale.js` reads the saved locale from the project settings at
startup. Its `native` catalog supports simple named substitutions and falls
back to English. `electron/copy-assets.mjs` copies the JSON files into
`standalone/messages` for packaged builds. The standalone state policy permits
only the three reviewed catalogs (`en.json`, `vi.json`, `fr.json`) in this
directory. Update the scoped list and copy step together when adding a locale.
After a successful locale save,
Appearance asks the main window bridge to refresh menus and the call tray
before reloading the renderer. Context menus pick up the locale when opened.

The global error boundary replaces the root layout. It reads the previous
document language before rendering its own HTML and keeps a small set of
fallback strings independent of the provider. It defaults to English if the
document has no supported language.

Run `bun run verify:i18n` to format each catalog entry with sample values,
check English key coverage and catch malformed ICU tags. Quote literal
angle-bracket placeholders in ICU strings, for example `builder-backup/'<date>'`.
The check does not exercise the arguments passed by individual components.

Check the File menu, browser and file context menus, keyboard labels,
installer prompts and a scheduled task in each language. Test the packaged
catalog path independently of the development checkout.
