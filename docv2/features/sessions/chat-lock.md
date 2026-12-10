# Encrypted chat lock

Chat Lock encrypts selected local chat artifacts and gates catalog/read/resume
until PIN or platform unlock succeeds. Project/session auto-lock and crash
recovery operate on Cortex-owned encrypted artifacts without mutating
provider-global stores.

Owners: `lib/chat-lock/`, `app/api/chat-lock/`, `electron/chat-lock-main.js`,
`components/chat-lock/`, engine/catalog/session gates.

ChatGPT web **Lock chat** is a separate server-side account feature.

Verify: `bun run verify:chat-lock`, typecheck/build, real seven-provider
resume/reseal, signed packaged Touch ID and physical Windows recovery before
release claims.
