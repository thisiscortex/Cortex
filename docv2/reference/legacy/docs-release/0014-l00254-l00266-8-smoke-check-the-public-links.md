## §8 Smoke-check the public links

```bash
for f in Cortex-Installer.dmg Cortex-Installer.exe install.sh install.ps1; do
  printf '%s -> ' "$f"
  curl -sIL -o /dev/null -w '%{http_code} %{url_effective}\n' \
    "https://github.com/thisiscortex/cortex-ai-sessions-dist/releases/latest/download/$f"
done
```

- **Expect:** four lines ending in `200` with URLs containing `cortex-vX.Y.Z`.
  The website buttons and the Drive installer links use these URLs.

