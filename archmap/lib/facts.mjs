/**
 * Picks a fact source, adds the derived views the model needs (tests per file,
 * hot files, directory rollup), and attaches the diff.
 *
 * facts.json is the only thing the model is allowed to treat as true. Anything
 * it writes into ir.json is checked back against this file by verify.mjs.
 */
import { hasCodegraph, readCodegraphFacts } from './facts-codegraph.mjs';
import { readFallbackFacts } from './facts-fallback.mjs';
import { collectDiff } from './git-diff.mjs';

const TEST_PATTERNS = [/(^|\/)tests?\//, /\.test\.[^/]+$/, /\.spec\.[^/]+$/, /(^|\/)verify-[^/]+$/];

export function buildFacts(root, options = {}) {
  const wantFallback = options.source === 'fallback';
  const useCodegraph = !wantFallback && hasCodegraph(root);
  const base = useCodegraph
    ? readCodegraphFacts(root, options)
    : readFallbackFacts(root, options);

  // Tests and blast radius must see past the filter: a `--filter lib/voice`
  // map is still covered by tests in scripts/ and still breaks callers in app/.
  const allEdges = [...base.edges, ...(base.external || [])];

  const facts = {
    schema: 'archmap/facts@1',
    source: base.source,
    generatedAt: new Date().toISOString(),
    root,
    filter: options.filter || null,
    files: base.files,
    symbols: base.symbols,
    edges: base.edges,
    tests: testsByFile(base.files, allEdges),
    directories: directoryRollup(base.files, base.edges),
    hubs: hubFiles(base.files, base.edges),
  };
  facts.diff = collectDiff(root, options.since, { files: base.files, edges: allEdges }, { depth: options.impactDepth });
  facts.stats = {
    files: facts.files.length,
    symbols: facts.symbols.length,
    edges: facts.edges.length,
    changedFiles: facts.diff ? facts.diff.changedFiles.length : 0,
  };
  return facts;
}

function isTestFile(file) {
  return TEST_PATTERNS.some((pattern) => pattern.test(file));
}

/**
 * A test covers a file when it imports/calls into it. Cheap, but accurate
 * enough to answer "if I touch this module, what should I re-run".
 */
function testsByFile(files, edges) {
  const known = new Set(files.map((file) => file.path));
  const map = {};
  for (const edge of edges) {
    if (!isTestFile(edge.from) || isTestFile(edge.to)) continue;
    if (!known.has(edge.to)) continue;
    (map[edge.to] ||= new Set()).add(edge.from);
  }
  return Object.fromEntries(
    Object.entries(map).map(([file, tests]) => [file, [...tests].sort()]),
  );
}

/**
 * Directory-level rollup, so a model planning groups can see the shape of the
 * repo without reading every file path.
 */
function directoryRollup(files, edges) {
  const byDir = new Map();
  for (const file of files) {
    const dir = topSegments(file.path, 2);
    const entry = byDir.get(dir) || { path: dir, files: 0, symbols: 0, inbound: 0, outbound: 0 };
    entry.files += 1;
    entry.symbols += file.symbolCount;
    byDir.set(dir, entry);
  }
  for (const edge of edges) {
    const from = topSegments(edge.from, 2);
    const to = topSegments(edge.to, 2);
    if (from === to) continue;
    if (byDir.has(from)) byDir.get(from).outbound += edge.weight;
    if (byDir.has(to)) byDir.get(to).inbound += edge.weight;
  }
  return [...byDir.values()].sort((a, b) => b.files - a.files);
}

/** Most depended-upon files — the ones a map must not omit. */
function hubFiles(files, edges, limit = 40) {
  const inbound = new Map();
  for (const edge of edges) {
    inbound.set(edge.to, (inbound.get(edge.to) || 0) + edge.weight);
  }
  return files
    .map((file) => ({ path: file.path, dependents: inbound.get(file.path) || 0 }))
    .filter((entry) => entry.dependents > 0)
    .sort((a, b) => b.dependents - a.dependents)
    .slice(0, limit);
}

function topSegments(file, count) {
  const parts = file.split('/');
  if (parts.length <= count) return parts.slice(0, -1).join('/') || '.';
  return parts.slice(0, count).join('/');
}
