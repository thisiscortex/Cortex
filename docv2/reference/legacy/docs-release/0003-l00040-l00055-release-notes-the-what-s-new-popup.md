## Release notes (the "What's new" popup)

Before tagging, add an entry to `release-notes.json` at the repo root, keyed by the bare version
(`"tag": "1.0.216"` for `cortex-v1.0.216`). Each item has a `kind` (`new` | `improved` | `fixed`) and
`text` in `en`, `vi` and `fr`. The file ships inside the app (the `/api/release-notes` route imports
it), so it is read offline and always matches the running build.

- After an update, the app shows only a small corner notice ("Updated to vX" with a "See what's new" link).
  Clicking the link opens the full notes dialog: the notes newer than the last version the user saw (stored
  in `<data>/whats-new.json`, which updates never replace), newest first, at most three. Closing either
  the notice or the dialog records the version, so it never shows again.
- A build with no entry in the gap shows nothing and just records the version, so skipping notes on a
  small build is fine. First installs, dev builds (empty tag) and rollbacks never show the popup.
- The popup waits while the installer is still running. `bun run verify:release-notes` checks the
  file (valid entries, en/vi/fr complete, unique tags) and the show-once logic.

