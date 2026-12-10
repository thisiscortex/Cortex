## Brain Editor planning baseline

`node scripts/run-brain-editor-baseline.cjs --out plans/brain-editor/baseline-2026-11-16`
captures the pre-editor clone/store, API/MCP, retrieval and mounted Manager cases
plus existing source-build/session/default/history regression groups once.
It refuses existing output, isolates module mocks by process and records hashes
and raw failures/TODOs. Preserve that directory; after implementation use a new
output directory and compare case IDs. See `plans/brain-editor/README.md` and
`TEST-MATRIX.md`; the original checkpoint did not ship an editor.

Brain Editor implementation uses the same runner with a fresh after-implementation
directory. Existing FAIL/TODO case IDs are retained as real assertions. New route,
source-revision migration, rebuild and mounted editor cases supplement that
comparison. Use separate processes for Bun module mocks; never overwrite the
original125-pass/2-fail/18-TODO snapshot. The compiler verifier also confirms that
all selected text reaches inference when the aggregate fits180,000 characters.

The local ad-hoc signer resolves entitlements from `electron-builder.config.cjs`,
matching the packager. Product profiles describe identity and permissions copy;
they do not expose an entitlements path. Re-signing an already packaged local
app does not require repeating the Next build.

