# REA App Store add-on

REA is an external App Store reverse-engineering add-on activated as an explicit
session MCP for supported providers. Install state, manifest/engine binding and
session setting must all agree; a toggle or installed directory alone is not
activation proof.

Owners: Core `lib/rea.ts`, App Store manifest/MCP engine, session routes/settings
and `components/session-workspace/ReaToggle.tsx`. Product source belongs to the
sibling `cortex-app-rea` repository.

Verify: app-owned MCP/App Store checks, Core session-MCP verifier, system
prompts, typecheck/build, real UI toggle + provider/native and packaged proof.
