/**
 * Turns a git ref into the "what changed" half of facts.json.
 *
 * Blast radius is computed from the fact edges rather than from git, so it
 * works identically on a CodeGraph index and on the regex fallback: walk the
 * dependency graph backwards from each changed file and collect the dependents.
 */
import { execFileSync } from 'node:child_process';

const DEFAULT_IMPACT_DEPTH = 2;

export function collectDiff(root, since, facts, options = {}) {
  if (!since) return null;

  const changedFiles = gitChangedFiles(root, since).filter((file) =>
    facts.files.some((entry) => entry.path === file),
  );

  const depth = Number.isInteger(options.depth) ? options.depth : DEFAULT_IMPACT_DEPTH;
  const impactedFiles = dependentsOf(changedFiles, facts.edges, depth);

  return { since, changedFiles, impactedFiles };
}

function gitChangedFiles(root, since) {
  // `<ref>...HEAD` asks for changes on this branch since it diverged, which is
  // what "what did I change" means to a person. Uncommitted work is added
  // separately so a map built mid-edit reflects the working tree.
  const committed = git(root, ['diff', '--name-only', `${since}...HEAD`]);
  const working = git(root, ['diff', '--name-only', 'HEAD']);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...committed, ...working, ...untracked])];
}

function git(root, args) {
  try {
    const out = execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function dependentsOf(seeds, edges, depth) {
  const reverse = new Map();
  for (const edge of edges) {
    if (!reverse.has(edge.to)) reverse.set(edge.to, new Set());
    reverse.get(edge.to).add(edge.from);
  }

  const seen = new Set(seeds);
  let frontier = seeds;
  for (let level = 0; level < depth && frontier.length; level += 1) {
    const next = [];
    for (const file of frontier) {
      for (const dependent of reverse.get(file) || []) {
        if (seen.has(dependent)) continue;
        seen.add(dependent);
        next.push(dependent);
      }
    }
    frontier = next;
  }

  // Seeds are "changed", not "impacted" — report only the ripple.
  for (const seed of seeds) seen.delete(seed);
  return [...seen].sort();
}
