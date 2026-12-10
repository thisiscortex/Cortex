/**
 * Report (default) or apply the one-time cleanup of Qwen3-TTS leftovers and
 * duplicate Pocket weights (lib/voice/migrate-legacy-voice.ts).
 *
 *   bun scripts/migrate-legacy-voice.ts            # dry run against the real home, deletes nothing
 *   bun scripts/migrate-legacy-voice.ts --apply    # perform it
 */
import { migrateLegacyVoice } from '../lib/voice/migrate-legacy-voice';
import path from 'node:path';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const summary = args.includes('--summary');
function option(name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires an absolute path`);
  if (!path.isAbsolute(value)) throw new Error(`${name} requires an absolute path`);
  return path.normalize(value);
}
const dataDir = option('--data-dir');
const ledgerPath = option('--ledger-path');
const report = migrateLegacyVoice({ dataDir, ledgerPath, dryRun: !apply });
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
if (summary) {
  console.log(`legacy voice cleanup: mode=${report.dryRun ? 'dry-run' : 'apply'} actions=${report.actions.length} freedBytes=${report.freedBytes} complete=${report.complete}`);
} else {
  console.log(`${report.dryRun ? 'DRY RUN' : 'APPLIED'} in ${report.dataDir}`);
  for (const action of report.actions) console.log(`  ${action.kind.padEnd(18)} ${mb(action.bytes).padStart(10)}  ${action.target}\n      ${action.reason}${action.applied ? ' [done]' : ''}`);
  if (!report.actions.length) console.log('  nothing to migrate');
  console.log(`${report.dryRun ? 'would free' : 'freed'} ${mb(report.freedBytes)}; complete=${report.complete}`);
}
if (!report.complete) process.exitCode = 2;
