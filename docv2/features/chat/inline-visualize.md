# Inline visualize

Provider-authored visualize directives create bounded cached HTML/resources and
render them in sandboxed frames with a theme/frame bridge. The cache is
rebuildable; a directive is not permission for arbitrary host access.

Owners: `lib/visualize/`, `components/visualize/`, `app/api/visualize/` and chat
Markdown integration.

Verify: `bun run verify:visualize`, Markdown regressions, typecheck/build and
real sandbox/theme/carousel proof.
