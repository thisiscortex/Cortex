# Composer and attachments

The composer submits visible text, provider/session settings and optional files.
New-session uploads are bounded, sanitized and staged under the selected cwd so
the provider can read them through normal permissions. Local `@path` completion
inserts names only; the provider still resolves/reads the path.

Owners: `components/chat/composer/`, session routes,
`components/session-workspace/` attachment/context helpers.

Boundaries: size limits, no arbitrary server path from upload name, no hidden
context leakage, and no web-source assumption of local cwd access.

Verify: composer/attachment regressions, typecheck and a real local file turn.
