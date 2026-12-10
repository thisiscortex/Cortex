## 4. Add the app to thisiscortex

`git pull` first, then edit:

| File | What to do |
|---|---|
| `data/appstore-registry.unsigned.json` | Add the `registryEntry` to `packages`, update `generatedAt` |
| `data/listings.json` | Add the `listing`. Insert by hand; do not rewrite the whole file with `JSON.stringify` |
| `scripts/verify-appstore-registry-route.ts` | Add one assert for the new app, the way the other apps do |

The registry decides which file the app installs from (pinned version and
SHA-256). The listing decides how the app card looks.

