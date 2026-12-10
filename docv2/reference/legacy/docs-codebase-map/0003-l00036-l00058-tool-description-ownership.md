## Tool description ownership

`lib/tool-descriptions.ts` owns pure provider-description selection, exact tool
input templates (as `toolDescriptions` message keys plus values) and bounded
one-line formatting; `lib/tool-command-meanings.ts` owns shell command parsing,
secret redaction and the plain-language command table.
`components/chat/work/useToolDescriptionTranslate.ts` formats the keys with
next-intl.
`ToolInvocationBlock.tsx` consumes it for card previews; `TurnActivityDisclosure.tsx`
consumes it for tool progress in grouped timelines. `scripts/verify-tool-descriptions.ts`
runs as part of `verify:chat-work-ui`.


The integrated macOS primary toolbar is owned by
`electron/main-window-options.js` (native chrome and main-window launch marker),
`electron/preload.js` (`windowChrome`), `app/layout.tsx` (pre-hydration marker),
`components/window-chrome/WindowChrome.tsx` (post-hydration marker restoration),
and `app/globals.css` (safe insets/drag regions/sidebar and chat alignment).
`electron/main-window-options.test.js` covers platform selection;
`scripts/verify-integrated-titlebar.cjs` mounts production window options,
preload, appearance script and CSS with representative toolbar markup in an
isolated Electron window.

