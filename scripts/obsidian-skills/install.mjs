#!/usr/bin/env node
/**
 * Installs the vendored Obsidian skills into provider skill roots.
 *
 *   node scripts/obsidian-skills/install.mjs [--check] <skillsRoot>...
 *
 * Each installed folder carries a `.cortex-obsidian-skills` marker holding the
 * pinned upstream commit. A folder without the marker belongs to the user and
 * is left alone; a Cortex copy from another commit is replaced. `--check` only
 * reports whether every root is current (exit 1 otherwise).
 *
 * Keep in sync with ensureObsidianSkillsInCodexHome in lib/obsidian-skills.ts.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MARKER = '.cortex-obsidian-skills';
const SOURCE_ROOT = path.join(HERE, 'skills');
const VERSION = fs.readFileSync(path.join(HERE, 'UPSTREAM_COMMIT'), 'utf8').trim();

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const roots = args.filter((arg) => arg !== '--check');
if (!roots.length) {
  console.error('usage: install.mjs [--check] <skillsRoot>...');
  process.exit(2);
}

let stale = 0;
for (const root of roots) {
  for (const name of fs.readdirSync(SOURCE_ROOT)) {
    const target = path.join(root, name);
    const markerFile = path.join(target, MARKER);
    if (fs.existsSync(target)) {
      if (!fs.existsSync(markerFile)) {
        console.log(`skip ${target} (user-owned)`);
        continue;
      }
      if (fs.readFileSync(markerFile, 'utf8').trim() === VERSION) continue;
    }
    stale += 1;
    if (checkOnly) {
      console.log(`stale ${target}`);
      continue;
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    fs.cpSync(path.join(SOURCE_ROOT, name), target, { recursive: true });
    fs.writeFileSync(markerFile, `${VERSION}\n`, 'utf8');
    console.log(`installed ${target}`);
  }
}

process.exit(checkOnly && stale ? 1 : 0);
