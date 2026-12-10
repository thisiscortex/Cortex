## 11. Internal browser

The packaged app embeds a native, persistent, multi-tab browser. Its UI
supports:

- address/search entry, navigation, reload, back/forward, new/close/switch tab;
- automatic tab-list refresh if a popup or tab closes before a pending switch or
  close command reaches the browser controller;
- a native address-bar context menu with undo, redo, cut, copy, paste, and
  select all in the Electron desktop app;
- a Browser Tools pane that starts closed; its toggle beside the
  back/forward/reload controls opens or hides the pane and its resizer so the
  page reclaims the space when the tools are hidden;
- a draggable Browser Tools divider that stays above the native page surface;
  the Electron view is clipped to the visible preview panel while the divider
  changes the tools height;
- desktop/mobile device presets and viewport rotation;
- native trackpad pinch-to-zoom from 100% to 300%, with no persistent toolbar;
  the gesture stays available after **Open in new window** because the live
  `WebContentsView` moves with the page; native pointer automation maps DOM
  coordinates through the visual viewport scale and pan offset after zoom;
- page inspect and click modes with element selection overlays;
- bounded visible-page text and redacted DOM-element readback plus agent/API
  inspect, click, type, key press, scroll, hover, native-select, drag, focus, and
  explicit wait/settle actions;
- a context list of selected elements and recorded actions;
- persistent network and console diagnostics with filters, clear actions, and
  expandable request rows that refresh to show redacted payload and response
  previews;
- browser history and top sites;
- a pinned first History entry for the bundled Mini App CLI SDK reference,
  served by Cortex's own Next.js backend in both development and packaged apps;
- Clear Data for pages, selected context, diagnostics, cookies, sessions,
  storage, cache, auth/code caches, resolver data, and shared dictionaries;
- OAuth popup promotion/handoff and Google passkey recovery controls; and
- native popup chips with focus/close actions.

The browser uses persistent Electron partitions and `WebContentsView`. It is a
desktop-only capability; without the Electron bridge the route returns a clear
`503` and the UI must feature-detect the native preload bridge.

