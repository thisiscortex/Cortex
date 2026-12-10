# Obsidian skills (vendored)

Agent skills from [kepano/obsidian-skills](https://github.com/kepano/obsidian-skills)
(MIT, see `LICENSE`), pinned to the commit in `UPSTREAM_COMMIT`. Cortex uses
them for the per-session **Obsidian** composer toggle instead of its own MCP
server.

| Skill | Use |
| --- | --- |
| `obsidian-cli` | Read, create, search, and manage notes through the official `obsidian` CLI (Obsidian ≥1.12 running, CLI enabled under Settings → General → Command line interface) |
| `obsidian-markdown` | Obsidian Flavored Markdown: wikilinks, embeds, callouts, properties |
| `obsidian-bases` | `.base` files: views, filters, formulas |
| `json-canvas` | `.canvas` files |

Upstream's `defuddle` and `knap` skills are not vendored: they need extra
global npm tools and are not vault operations.

## How Cortex attaches them

See `lib/obsidian-skills.ts`.

- **Claude**: an opted-in turn is spawned with `--plugin-dir scripts/obsidian-skills`,
  so the skills exist only in that session (as `obsidian:<skill>`).
- **Codex**: Codex has no per-spawn skill root. `install.sh` / `install.ps1`
  run `install.mjs ~/.codex/skills`; Cortex copies them into its isolated Meta
  and Local `CODEX_HOME`s on demand. An opted-in turn also gets
  `sandbox_workspace_write.network_access=true`, because the seatbelt otherwise
  blocks the CLI's Unix socket (`~/.obsidian-cli.sock`).
- Both providers receive guidance naming Cortex's Knowledge Graph vault and its
  folder layout.

The CLI runs as an ordinary shell command, so the normal permission mode
applies: Default mode asks before each Claude `obsidian` command, and Codex's
Plan mode (read-only sandbox) cannot reach the app.

## Updating

```bash
git clone --depth 1 https://github.com/kepano/obsidian-skills /tmp/obsidian-skills
for s in obsidian-cli obsidian-markdown obsidian-bases json-canvas; do
  rm -rf scripts/obsidian-skills/skills/$s
  cp -R /tmp/obsidian-skills/skills/$s scripts/obsidian-skills/skills/$s
done
cp /tmp/obsidian-skills/.claude-plugin/plugin.json scripts/obsidian-skills/.claude-plugin/plugin.json
git -C /tmp/obsidian-skills rev-parse HEAD > scripts/obsidian-skills/UPSTREAM_COMMIT
```

A new commit makes the installer and the runtime copy replace older Cortex-installed
folders; folders without the `.cortex-obsidian-skills` marker are never touched.
