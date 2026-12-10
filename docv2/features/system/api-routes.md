# API route contract

Next route files under `app/api/**/route.ts` are the source of truth for method,
input validation, status/error codes, cache policy and streaming. Backing logic
belongs in the owning feature module rather than copied across routes.

The exact generated inventory is
[`../../audit/generated/http-routes.md`](../../audit/generated/http-routes.md).
It currently detects 396 route files and their exported methods. It does not
infer full payload schemas.

For legacy payload prose not yet promoted, use the heading-sized
[`INTERFACES.md` reference index](../../reference/legacy/docs-interfaces/README.md).

For a route change, update the owning feature card and focused contract test.
Do not maintain a second manual global catalog.

Owners: each `app/api/` first segment maps to one feature/provider owner in
`docv2/source/owners.json`; route code owns its payload and status contract.

Verify: route status/error/method/stream tests, typecheck and rerun the docs-v2
audit to expose new unowned/undocumented routes.
