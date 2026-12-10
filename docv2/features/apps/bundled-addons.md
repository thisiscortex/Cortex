# Bundled and external add-ons

Callbot, OpenMontage, Crucix and other Store products keep product-specific
install/runtime/bridge owners while sharing App Store lifecycle contracts.
Workspace hints or installed flags may expose tools only under their explicit
product/session predicates.

Owners: product installers/config modules, `lib/crucix-*`,
`electron/crucix-main.js`, add-on assets and external app repositories. Use the
App Store/manifest cards for shared trust rules.

Verify: the focused product verifier, install state/error/progress polling,
typecheck and packaged asset/runtime inspection. Never claim an external app
released from Core fixtures alone.
