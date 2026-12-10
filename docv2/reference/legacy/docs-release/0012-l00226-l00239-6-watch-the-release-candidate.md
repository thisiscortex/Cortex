## §6 Watch the release candidate

```bash
gh release view cortex-vX.Y.Z --repo thisiscortex/cortex-ai-sessions-dist \
  --json isDraft,isPrerelease,assets --jq '{isDraft,isPrerelease,assets:[.assets[].name]|sort}'
```

- **Expect:** a draft appears once either run passes `Opening release
  candidate`. The first platform to finish logs `Release candidate
  cortex-vX.Y.Z stays a draft until <other> finishes (missing ...)` with
  `"published":false` — normal, not a failure. The second logs
  `Published cortex-vX.Y.Z as the latest release.`
- Report each platform's upload to the owner as it happens (§10).

