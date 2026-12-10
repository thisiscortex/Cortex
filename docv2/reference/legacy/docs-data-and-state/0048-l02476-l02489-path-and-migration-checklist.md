## Path and migration checklist

For any state/path change:

- verify development and packaged cwd behavior;
- verify macOS and Windows path logic, and Linux where supported;
- preserve or migrate existing user data;
- keep provider-owned data provider-compatible;
- update installer/support bundle contents if a required file moved;
- update `electron/copy-assets.mjs` for packaged runtime dependencies;
- update `.gitignore`, this document, and `CODEBASE_MAP.md`;
- test with a clean state root and an upgraded existing state root; and
- confirm no secret crosses into client-rendered props or build artifacts.

