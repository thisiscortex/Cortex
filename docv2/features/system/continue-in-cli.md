# Continue in CLI

Continue-in-CLI archives a supported web conversation into a safe local project
and starts a selected local provider. It preserves declared source fidelity,
downloads/redacts bounded assets and warns about partial history. The original
web thread remains remote and is not converted into an Engine session.

Owners: `lib/conversation-project.ts`, `lib/web-conversation-project.ts`,
`lib/ui-conversation-sources.ts`, import route and workspace/popup UI.

Verify: `bun run verify:conversation-project` with full/partial assets,
redaction, unsafe target and generated-project handoff.
