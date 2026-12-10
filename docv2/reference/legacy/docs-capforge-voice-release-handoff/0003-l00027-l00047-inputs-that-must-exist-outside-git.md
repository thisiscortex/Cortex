## Inputs that must exist outside Git

- A keychain identity whose name begins with `Developer ID Application:` and
  whose Team ID is the intended release team.
- Exactly one notarization credential strategy. Prefer an existing
  `notarytool` keychain profile; never put its password, API key, `.p8`, or
  keychain material in either repository.
- GitHub write access to the private CapForge repository and the public voice
  runtime repository.
- The App Store registry Ed25519 private key, stored outside the repositories
  with owner-only permissions.
- An explicit decision for the CapForge production version. The current
  development identity is `2.4.0-cortex.1`; the production registry flow
  requires the manifest version and `v<version>` tag to use the supported
  release version syntax. `2.4.1` is the suggested next version, but do not
  apply it without confirming that release number.
- An explicit redistribution decision for the Jarvis clone. Either document
  the right to redistribute it, publish a separately licensed voice pack, or
  keep clone creation user-provided. Do not upload the current clone merely
  because local PCM verification passed.

