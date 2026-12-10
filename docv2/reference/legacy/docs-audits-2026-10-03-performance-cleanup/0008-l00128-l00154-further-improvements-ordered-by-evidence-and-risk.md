## Further improvements, ordered by evidence and risk

1. **Build tracing**: the measured baseline compiles in 6.8 minutes and its
   sampled CPU is dominated by glob/lstat/GC; one build RSS sample was
   4,299,056 KiB (4.10 GiB), not a measured peak or retained-heap estimate.
   Next constructs the webpack tracing plugin without the configured output
   excludes, which take effect later. First qualify a narrower external-user-path
   trace boundary against the same generated-tree fixture, exact runtime asset
   inventory and production server. Do not disable tracing globally or use a
   post-filter as proof of less traversal. No fix or saving is claimed yet.
2. **Optional renderer loading**: main route first-load JS is 689 kB in both
   builds (shared portion 102 kB). `ModalsContainer` statically imports Settings,
   Usage, Builder, tasks, model settings and App Store drawer; the drawer statically
   imports AppStorePanel. Measure per-chunk attribution, panel-open latency and
   startup effect ownership before adding lazy boundaries. A file split alone
   has not demonstrated less shipped JS.
3. **Remaining component ownership**: current SessionsApp 8,033 lines,
   ChatComposer 3,348, AppStorePanel 2,367, BotControl 1,139, internal-browser main
   13,180. Prefer local feature/hook extraction with actual effect-order and
   cleanup proof; these are maintenance observations, not measured speedups.
4. **Further app extraction**: CapForge legacy source is 313 manifest-owned
   assets, roughly 3.7 MiB; removing it needs a qualified legacy receipt/job/model
   migration, rollback and signed app-owned runtime. Bundled Dopamine (~1.2 MiB)
   and OpenBot remain active. Any new app boundary must first pass local artifact,
   provider/native lifecycle, update and uninstall tests before the user creates
   its remote repo. No new repository, branch, worktree, commit or push was made.

