/**
 * Share byte-identical native libraries across Cortex's Python venvs.
 *   bun scripts/dedupe-shared-libs.ts            dry run (default): prints the plan
 *   bun scripts/dedupe-shared-libs.ts --apply    hardlink duplicates to <data>/shared-libs/store
 *   --root label=path   (repeatable) replaces the default roots;  --json  machine output
 */
import { dedupeRoots, defaultDedupeRoots, type DedupeRoot } from '../lib/shared-libs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const json = args.includes('--json');
const roots: DedupeRoot[] = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] !== '--root') continue;
  const match = /^([^=]+)=(.+)$/.exec(args[i + 1] ?? '');
  if (!match) throw new Error('--root expects label=path');
  roots.push({ label: match[1], path: match[2], kinds: 'all' });
}
const mib = (n: number) => `${(n / 1048576).toFixed(1)} MiB`;
const result = await dedupeRoots(roots.length ? roots : defaultDedupeRoots(), { dryRun: !apply, wait: false });
if (json) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`${result.dryRun ? 'DRY RUN (nothing changed)' : 'APPLIED'}: status=${result.status}, scanned ${result.filesScanned} files, ${result.candidates} candidates, ${result.filesHashed} hashed`);
  if (result.status === 'already-running') console.log(`another dedupe is running (pid ${result.holder?.pid})`);
  for (const g of result.groups) console.log(`  ${mib(g.bytesSaved).padStart(10)}  ${mib(g.size).padStart(9)}  x${g.paths.length}${g.createsStoreFile ? '+store' : ''}  ${g.sha256.slice(0, 12)}  ${g.paths[0] ?? '(store only)'}`);
  console.log(`${result.dryRun ? 'would relink' : 'relinked'} ${result.dryRun ? result.groups.reduce((n, g) => n + g.paths.length, 0) : result.relinked} paths; ${result.dryRun ? 'would save' : 'saved'} ${mib(result.bytesSaved)} (${result.bytesSaved} bytes)`);
  if (result.pruned.length) console.log(`${result.dryRun ? 'would prune' : 'pruned'} ${result.pruned.length} unreferenced store entries`);
  for (const s of result.skipped) console.log(`  skipped ${s.path}: ${s.reason}`);
}
process.exit(result.status === 'already-running' ? 2 : 0);
