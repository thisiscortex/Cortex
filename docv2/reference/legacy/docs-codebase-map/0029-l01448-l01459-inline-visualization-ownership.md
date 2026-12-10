## Inline visualization ownership

- `components/visualize/`: registration lifecycle, streaming skeleton, sandboxed
  frame, private host bridge and source-file controls.
- `components/markdown/markdownPlugins.ts`, `markdownComponents.tsx` and
  `MarkdownMessage.tsx`: assistant directive parsing and finalized render context.
- `lib/visualize/`: pure directive parser, canonical path/fragment validation,
  immutable snapshots, installed-kit verification/fallback and widget state.
- `app/api/visualize/route.ts`, `app/api/visualize/[id]/route.ts`: registration
  and sandboxed document serving.
- `scripts/verify-visualize.ts`: parser, policy, snapshots, state and kit checks.

