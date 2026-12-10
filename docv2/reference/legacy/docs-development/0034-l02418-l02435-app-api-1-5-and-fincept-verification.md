## App API 1.5 and Fincept verification

Run `bun run verify:appstore-approvals`, the host-bridge/AG-UI/MCP-services and
App Store core/engine verifiers, typecheck and build for shared confirmation
changes. The approval verifier bundles its TypeScript harness and executes it
on Node, matching desktop Next: Bun 1.3.14's node:http shim does not reliably
propagate Unix-socket disconnects in this test. It checks real Node socket
cancellation, permission/identity/argument binding, replay/expiry, native prompt
defaults and actual installer/service child environment filtering. Generated
verifier files are removed on completion.

Fincept's sibling repository owns native source/payload provenance, synthetic
credential/approval/job tests, the real native/provider/dialog/Stop verifier and
the checkout/archive/fixture-signed-registry/uninstall ladder. The release also
requires the full corresponding-source archive and its build-manifest receipt.
A successful native/dialog fixture is not a funded broker execution test or
proof of production GitHub App installation access. See `APPSTORE_FINANCE_APPS.md`.

