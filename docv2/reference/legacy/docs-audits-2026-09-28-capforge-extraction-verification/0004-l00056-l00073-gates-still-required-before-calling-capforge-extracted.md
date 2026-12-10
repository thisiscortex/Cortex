## Gates still required before calling CapForge extracted

- Restore deployment access for `example-owner/thisiscortex` commit `e13d052`.
  Vercel blocked its deployment immediately; its project page was not visible
  to the current browser account. Hosted GitHub App access to the new private
  repository still requires a live authorized token proof before relying on it.
- Move artifact/installer ownership and the native shell/IPC/job lifecycle to
  a versioned app-owned contract. Current Core still copies all 313 files into
  standalone and bundles `electron/capforge-*`, `lib/capforge/*`, legacy App
  Store routes and MCP glue. No bundle-size reduction is claimed yet.
- Publish a pinned prebuilt renderer and Python/runtime component through an
  authorized signed private distribution, then change the installer to consume them
  without user-side npm/pip/build. The private source repository by itself is
  not an unauthenticated artifact endpoint.
- Prove real managed install/Open, long WhisperX job, playback seek, edit/export,
  window close/resume, update rollback and uninstall in an isolated profile;
  verify exact native signature and signed registry readback. The read-only
  App Store computer-use check and hermetic unit tests do not prove these.
