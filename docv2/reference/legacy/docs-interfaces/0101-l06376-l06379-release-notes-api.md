## Release notes API

`GET /api/release-notes` returns `{ releases, tag, deferred? }`: the bundled notes (`release-notes.json`) the user has not seen for the running build, or `releases: []`. `deferred: true` means an update is still installing. `POST /api/release-notes` with `{ tag }` records that version as seen; only the running build's tag is accepted (400 otherwise). State: `<data>/whats-new.json`.

