/**
 * Child process for scripts/verify-shared-libs.ts.
 *   worker.ts dedupe <config.json>   config: { roots, storeDir, delayMs, minBytes }
 * Prints `replacing <n>` before each replacement (so the parent can kill it mid-run)
 * and one `RESULT {json}` line at the end.
 */
import fs from 'node:fs';
import { dedupeRoots } from '../../lib/shared-libs/dedupe';

const [mode, configPath] = process.argv.slice(2);
if (mode !== 'dedupe') throw new Error(`unknown mode ${mode}`);
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { roots: Array<{ label: string; path: string }>; storeDir: string; delayMs: number; minBytes: number };
const result = await dedupeRoots(config.roots, {
  dryRun: false,
  storeDir: config.storeDir,
  minBytes: config.minBytes,
  afterTempLink: async (_target) => {
    process.stdout.write('templinked\n');
    await new Promise((resolve) => setTimeout(resolve, config.delayMs));
  },
  beforeReplace: async (_target, index) => {
    process.stdout.write(`replacing ${index}\n`);
  },
});
process.stdout.write(`RESULT ${JSON.stringify({ status: result.status, relinked: result.relinked, bytesSaved: result.bytesSaved, holder: result.holder })}\n`);
