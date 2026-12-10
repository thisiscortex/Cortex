## Shared native libraries: do not vendor torch (host-provided uv cache)

Several apps need the same heavy wheels (`torch`, `numpy`, `scipy`, `mlx`,
`llvmlite`). Cortex keeps ONE copy on disk, so a new app must not ship its own:

- **Python apps use uv, and take the host environment as given.** The stack
  environment already sets `UV_CACHE_DIR=<data>/shared-libs/uv-cache` and
  `UV_LINK_MODE=hardlink`; `uv sync` / `uv pip install` then hardlink each wheel
  file from the one cache into your venv. Do not set your own `UV_CACHE_DIR`,
  `UV_LINK_MODE=copy`, `--no-cache` or `--link-mode copy`, and do not vendor a
  prebuilt venv or wheelhouse inside your release archive.
- **Pin versions that already exist when you can.** Sharing is by sha256 of the
  bytes, so the same `torch==` as another app costs nothing and a different one
  costs a second copy. Check `node scripts/audit-shared-libs.mjs` for the
  versions on a machine before choosing a pin.
- **Weights go through `models[]` (the HF hub cache),** never into your app tree.
- **Never write to an installed library in place** (`open(path, 'r+b')`,
  patching a `.so`/`.dylib`). Installed libs may be hardlinked and read-only;
  an in-place write would change every app that shares the file. Replace by
  writing a new file and renaming (pip and uv already do).
- **Do not rely on the path of a native lib staying one inode.** Cortex may
  later swap a byte-identical copy for a hardlink (atomic rename; running
  processes are unaffected, signatures stay valid).
- Signed third-party bundles (`*.app`) are never rewritten or re-signed.

Verify with `bun run verify:shared-libs`; see `DATA_AND_STATE.md` (shared-libs row).

