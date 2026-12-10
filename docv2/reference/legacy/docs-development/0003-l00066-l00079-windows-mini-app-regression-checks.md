## Windows Mini App regression checks

`verify:miniapp-native-install` and `verify:miniapp-tauri-local` exercise the
macOS process-table reader with injected paths on Windows too. Only the Windows
host normalizes fixture backslashes; production macOS process matching is
unchanged. Passing these checks does not enable local native installation on
Windows or replace physical native acceptance.

The long streaming Markdown parity test retains all 8,346 suite assertions.
Its timeout is 180 seconds on Windows and 60 seconds elsewhere: the uncached
oracle alone measured about 44 seconds on the Windows QA host, while cached
splitting took about 0.23 seconds. This is a correctness-test allowance, not a
renderer performance target or a runtime change.

