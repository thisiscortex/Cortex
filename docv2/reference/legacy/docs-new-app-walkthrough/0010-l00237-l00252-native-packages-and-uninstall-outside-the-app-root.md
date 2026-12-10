## Native packages and uninstall outside the app root

For an executable native skill such as Impeccable, build the pinned upstream and
use its installer with the local bundle. An isolated staging project avoids
installer migrations overwriting existing user skills; publish the exact staged
files only after checking collisions and recording a durable receipt. Native
resources must be exercised through the provider, not just read as Markdown.

API 1.4 adds `lifecycle.beforeRemove` for external-resource cleanup before
uninstall/replacement. Test modified files, partial install, active runtime,
cleanup failure/timeout and retry. Preserve user artifacts, and leave the app root
available on failure. Hooks installed independently by users are outside the
receipt; do not advertise that the app can undo them. API 1.4 must ship before a
wrapper requiring it is published. See `scripts/verify-appstore-lifecycle.ts` for
the generic engine contract tests.

