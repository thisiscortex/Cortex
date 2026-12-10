## 5. Sign, verify, deploy

In the `thisiscortex` repo. The private key file must have mode `600` and must not
be committed.

```bash
APP_STORE_REGISTRY_PRIVATE_KEY=cortex-registry-2026.pem bun run sign:appstore-registry
```

```bash
bun run verify:appstore-registry
```

```bash
bun run build
```

Then commit **both registry files** together with `listings.json` and the verify
file, and push. Vercel deploys automatically.

- **Never edit** `data/appstore-registry.json` (the signed file) by hand. One
  signature covers every app; a bad signature means **no app can be installed**.
- If someone else just published, do not merge the signed file: take the latest
  version, re-apply your change to the unsigned file and sign again.

