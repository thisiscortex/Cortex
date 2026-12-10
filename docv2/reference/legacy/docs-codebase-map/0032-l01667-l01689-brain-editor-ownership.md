## Brain Editor ownership

- `components/perspectives/editor/BrainEditor.tsx`: feature dialog, profile actions,
  file navigation and unsaved-change choices; Manager launches the editor.
- `components/perspectives/editor/useBrainEditor.ts`: paged reads, revision-aware
  mutations, dirty buffer, conflicts and stale-load protection.
- `components/perspectives/editor/BrainEditorFilePane.tsx`: bounded source editing
  and existing safe Markdown preview.
- `components/perspectives/editor/BrainEditorRebuild.tsx`: explicit saved-source
  selection,20-source/180k budget and separate-artifact rebuild.
- `components/perspectives/editor/brain-editor.module.css`: scoped responsive
  editor styles using existing semantic theme tokens.
- `lib/perspectives/editor.ts`: logical file descriptors/read/save, with no
  client-controlled disk paths; `store.ts` owns source snapshots and mutation claims.
- `lib/perspectives/rebuild.ts`: exact-revision selected-source preparation shared
  by UI/MCP; `jobs.ts` owns the existing lifecycle and attributed prepared input.
- `app/api/perspectives/[id]/editor/route.ts`: trusted editor API. Brain MCP
  contracts/adapters remain in `lib/cortex-tools/` and `core-tools.mjs`.
- `tests/perspectives/brain-editor-{store,api-mcp,retrieval}-baseline.test.ts`,
  `brain-editor-ui-baseline.fixture.tsx`: stable regression/acceptance cases.
- `scripts/verify-brain-editor-ui-baseline.cjs`, `run-brain-editor-baseline.cjs`:
  mounted unit harness and immutable before/after snapshots under `plans/brain-editor/`.

