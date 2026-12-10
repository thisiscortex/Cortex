### Cortex background browser (App API 1.9)

An MCP-only app that needs read-only access to a signed-in site may declare
`browser:background` and `cortexApiRange: ">=1.9 <2"`. The process-side host
socket exposes `browser.background` through the SDK's generic `call()` method.
Apps that need to open a public disclosure button can additionally declare
`browser:interact` with API `>=1.10 <2` and call `browser.backgroundClick` on
their existing page with exact `expectedUrl` and `buttonText`. This separately
granted interaction does not allow form submission, links, scripts or access
to other apps' pages; app-owned adapters must keep their actions within the
user's task. See `INTERFACES.md` for the bounded contract.
It supports bounded `navigate`, `read` and `release` operations on a hidden page
owned by that app/session key. It does not expose cookies, headers, raw CDP,
arbitrary JavaScript, clicks, form submission, uploads, user tabs or browser
history. Use it for source adapters that can navigate a URL and parse bounded
page text/links. Keep source-specific URLs, parsing and ranking in the app repo.
Uninstall/update closes the app's hidden pages but preserves the shared Cortex
Browser session and user tabs.

