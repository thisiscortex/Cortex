# Comp AI CRM

Comp CRM is an App Store product with a dedicated window, OAuth onboarding,
runtime overlay, MCP and host-routed LLM bridge. The model/provider selection is
host validated; OAuth console automation uses a separate partition and explicit
confirmation for external writes.

Owners: `lib/comp-crm/`, `app/api/appstore/crm*/`, `scripts/comp-crm/`,
`scripts/crm-mcp/`, `electron/comp-crm-main.js`,
`electron/crm-oauth-capture.js`.

Turn capabilities bind session/turn/origin and expire. Secrets never re-enter
provider pages or model context.

Verify: `verify:comp-crm`, window verifier, production overlay build,
browser/OAuth regressions, typecheck, packaged assets and real macOS onboarding/
OAuth capture.
