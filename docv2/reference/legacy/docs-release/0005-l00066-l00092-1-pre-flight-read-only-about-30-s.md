## §1 Pre-flight (read-only, about 30 s)

```bash
cd <repo-root>
git fetch -q origin
bun run release:preflight cortex-vX.Y.Z
```

The script changes nothing and prints no secret. It checks: the release commit
(`origin/main`), the highest pushed tag, that the tag is not on origin and has
no release/draft in the dist repo, `gh auth`, `SENTRY_AUTH_TOKEN_CORTEX` in
`.env.local` of the main checkout and of the release clone,
`~/signing/notary.env` (`NOTARY_P8`, `NOTARY_KEY_ID`, `NOTARY_ISSUER_ID`) and
the `.p8` key, a `Developer ID Application` identity in the keychain, Rosetta 2,
the pinned Bun, `verify:release-candidate`, and whether `ssh windows` answers.

- **Expect:** last line `PRE-FLIGHT PASSED`. `WARN release clone` (first
  release on this Mac) and `WARN ssh windows` are allowed.
- **If any `FAIL`:** stop; report each FAIL line to the owner (§10 format) and
  wait. For a missing token, ask the owner to add
  `SENTRY_AUTH_TOKEN_CORTEX=<token>` to `.env.local` (not `.env`: the scripts
  never read `.env`, and a plain `SENTRY_AUTH_TOKEN` line there is ignored).
  When the owner explicitly asks to skip Sentry for this release, set
  `CORTEX_RELEASE_SKIP_SENTRY=1` for preflight and both platform scripts. This
  skips only the exact-build source-map upload; it does not remove observability
  from the app.

