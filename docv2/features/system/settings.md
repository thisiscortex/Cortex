# Settings

Settings combine profile-owned global preferences with provider/home/session
overrides. Feature modules own validation and persistence; the modal is a
composition surface. Settings that change provider context/tools apply at the
documented next-turn/process boundary.

Owners: `lib/settings.ts`, `lib/session-settings.ts`, settings API/components
and each feature's settings slice.

Secrets use dedicated credential owners, not the general settings JSON.
Migration/default changes must preserve product/profile isolation and ambiguous
legacy session rows.

Verify: settings/session-settings verifiers, migrations, both themes, provider
resume behavior and typecheck.
