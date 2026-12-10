## Dependency removal measurement (candidate snapshot)

Same Node 22.23.2/Bun 1.3.14/macOS arm64 machine, warm package cache, isolated
fresh trees, lifecycle scripts disabled, one warm-up per variant and five
alternating AB/BA pairs. Baseline Next compilation was CPU-active throughout
both variants; these are dependency materialization measurements, not clean
application installation or renderer responsiveness.

| Metric | Before | Candidate | Delta |
| --- | ---: | ---: | ---: |
| Install median | 1,404.946625 ms | 1,335.367625 ms | -4.95243% |
| Min–max | 1,377.347667–1,431.046917 ms | 1,312.666083–1,349.845709 ms | Five samples each |
| Logical installed bytes | 1,058,404,964 | 1,048,884,145 | -9,520,819 |
| Regular files | 74,714 | 71,631 | -3,083 |
| Bun installed packages | 1,026 | 995 | -31 |

Raw samples and input SHA-256s:
[`2026-10-03-dependency-install-bench.json`](2026-10-03-dependency-install-bench.json).
The candidate npm lock removes 30 package locations, adds none, and changes no
retained package version. Bun re-hoists dependencies; every retained resolution
record exists byte-for-byte in the old lock. No new package resolution was added.

