# Local Concierge

Local Business/Direct-number Call Concierge is a disabled-by-default,
owner-bound calling foundation. It separates candidate discovery, staged target,
campaign state, call authority, changed-terms decision, native media and final
result. An MCP capability is transport, never call/commit authority.

Direct calls require a single user message with an explicit call request,
one contiguous E.164 number and a supported purpose such as what to ask or
confirm. Vietnamese supports `Call` or `Gọi` followed by the number and
`và hỏi` plus the question. A number alone or a timing word like “now” is insufficient. The
host consumes the instruction once and never borrows a previous turn’s consent.

Owners: `lib/local-concierge/`, matching APIs/components, provider runner MCP
wiring, `electron/local-concierge-*`, native macOS/Windows call-audio helpers
and `scripts/local-concierge-mcp/`.

Flags, fake adapters, staged numbers, BlackHole profiles, unsigned packages or
matching receipts do not prove a physical production call.

Verify: local-concierge core/MCP/native/call-audio suites, typecheck and separate
signed-artifact plus physical macOS/Windows call evidence.
