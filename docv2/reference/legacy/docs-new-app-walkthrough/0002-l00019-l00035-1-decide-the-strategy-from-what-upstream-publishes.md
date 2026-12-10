## 1. Decide the strategy from what upstream publishes

Caveman's MCP server is an MIT Node launcher plus a BSL-licensed Go binary the
launcher downloads. The npm package `caveman-mcp` was **not published** — the
plan assumed `npm-pin` and had to change.

```bash
npm view caveman-mcp versions   # E404 → npm-pin is off the table
```

Check this before writing the manifest. `git-pin` was the answer: the launcher
lives in the upstream tree and needs nothing but Node builtins.

> Do not assume a package exists because a README installs it. Caveman's README
> documents `npx caveman-mcp`; the package is unpublished. Also confirm you have
> the right project — `caveman` on npm is an unrelated templating engine.

