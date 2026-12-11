# Chat Markdown and tool rendering

Chat surfaces render streamed and persisted Markdown, tables, code, links,
thinking, tools and subagents through shared formatters/components. Tool
descriptions prefer bounded provider prose, then exact localized known-tool and
command meanings. Rendering never rewrites provider transcripts.

Owners: `components/markdown/`, `components/format.tsx`, `components/chat/`,
`lib/tool-descriptions.ts`, `lib/tool-command-meanings.ts`.

File links route through the file-target/preview boundary; untrusted HTML is
not executed as chat content.

Verify: `verify:chat-markdown`, surface regressions, file-preview and transcript
renderer checks, typecheck/build and the mounted Electron streaming benchmark
for performance changes.

## Signed ChatGPT tag bundles

Cortex loads the local `/api/chatgpt-markdown-bundle` route on app startup.
The Node server shares one download attempt per app process and verifies the
Ed25519 signature over the exact JSON payload, validates schema 1 and accepts
only newer versions. It atomically saves the last verified envelope under
`CORTEX_DATA_DIR/chatgpt-markdown/` and keeps it after a download or validation
failure. Built-in tags remain available independently.

A bundle only aliases new tag names to the reviewed list of existing
components. It carries no JavaScript, HTML templates or new widget capabilities.
Cortex reads the private `thisiscortex/cortex-markdown` bundle through GitHub CLI
authentication, or from a public HTTPS endpoint set by the operator with
`CORTEX_CHATGPT_TAG_BUNDLE_URL`. Both delivery paths use the same pinned public key.
