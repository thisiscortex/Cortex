/** Repair Cortex's derived Muse rollouts; never edits Muse's authoritative logs. */
import fs from 'node:fs';
import path from 'node:path';
import { META_CODEX_SESSIONS_DIR } from '../lib/paths';
import { cwdToSlug } from '../lib/sessions';
import { closeMuseCodeHosts } from '../lib/meta-model-api/muse-code-host';
import { museProjectionMetadata, rebuildMuseProjectionFile } from '../lib/meta-model-api/muse-code-rebuild';

const args = process.argv.slice(2);
if (!(args.length === 1 && args[0] === '--all') && args.length !== 2) {
  console.error('Usage: bun scripts/rebuild-muse-code-projections.ts --all | <slug> <sessionId>');
  process.exitCode = 2;
} else {
  let repaired = 0;
  let failed = 0;
  const files: string[] = [];
  function walk(directory: string, depth: number) {
    if (depth > 3 || !fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(file);
    }
  }
  try {
    walk(META_CODEX_SESSIONS_DIR, 0);
    for (const file of files) {
      let meta;
      try { meta = museProjectionMetadata(file); } catch { continue; }
      if (args[0] !== '--all' && (cwdToSlug(meta.cwd) !== args[0] || meta.sessionId !== args[1])) continue;
      try { await rebuildMuseProjectionFile(file); repaired++; console.log(`Rebuilt ${meta.sessionId}`); }
      catch (error: any) { failed++; console.error(`Preserved ${meta.sessionId}: ${error?.message || 'repair failed'}`); }
    }
    console.log(`${repaired} rebuilt, ${failed} preserved after errors.`);
    if (failed || (args[0] !== '--all' && !repaired)) process.exitCode = 1;
  } finally { await closeMuseCodeHosts(); }
}
