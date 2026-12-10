# Session catalog

The catalog normalizes provider projects/sessions into sidebar pages while
preserving provider/home identity. It supports bounded paging, refresh,
resolution and cache invalidation after mutations. A display row is not proof
that the provider session is readable; open/read must validate again.

Owners: `lib/session-catalog/`, `app/api/session-catalog/`, provider stores and
`components/session-workspace/hooks/useSessionCatalog.ts`.

Boundaries: no cross-home identity collision, no full transcript scan for
routine listing, and no stale cache after rename/delete/adoption.

Verify: catalog/provider regressions, open exact identities, typecheck and a
real sidebar refresh across at least two providers.
