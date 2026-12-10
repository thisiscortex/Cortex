## 2. Pin the COMMIT, never the tag object

```bash
git rev-parse v2.5.0     # 58d8b30… ← the TAG OBJECT. Wrong.
git rev-list -n1 v2.5.0  # f9a039a9… ← the commit. Right.
```

`gitFetchSource` fetches the SHA, checks out `FETCH_HEAD`, then re-reads `HEAD`
and compares. An annotated tag's own SHA resolves to the commit it points at, so
the comparison fails:

```
source_pin_mismatch: The checkout of … is at f9a039a9…, not the pinned 58d8b30…
```

This is the pin check doing its job. Confirm the pinned tree still ships every
path your manifest names before you commit to it:

```bash
git ls-tree <sha> mcp/bin/ skills/caveman/
```

