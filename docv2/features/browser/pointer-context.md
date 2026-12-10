# Pointer context

`pointer_context` captures only the one window under the pointer when the tool
is explicitly called. It never passively captures, never opens System Settings
and never grants authority from the captured content.

Owners: `native/pointer-context/`, `electron/pointer-context-{main,policy}.js`,
`lib/pointer-context/`, pointer-context routes/MCP tools/components and Builder
dev-run PID ownership.

Verify: `verify:pointer-context`, Cortex/Builder MCP and session-settings checks,
typecheck/build and real macOS Builder dev-run E2E.
