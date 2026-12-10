# app's entry in data/listings.json, next to its tagline
npm run verify:appstore-registry && npm run build
```

Commit both files together, push, then read the **live** endpoints rather than
assuming propagation:

```bash
curl -s https://www.thisiscortex.com/api/listings | grep <app-id>.png
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
  https://www.thisiscortex.com/assets/<app-id>.png
```

Then open the Store in `bun run electron:dev` and look at the card. A 404 on the
asset renders as an empty dark tile — which looks deliberate, and is the reason
to check with your eyes rather than with the JSON alone.

