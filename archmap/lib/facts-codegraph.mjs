/**
 * Reads structural facts straight out of a CodeGraph index
 * (`.codegraph/codegraph.db`). This is the deterministic half of archmap: every
 * file, symbol and relationship here came from a parser, not from a model.
 *
 * Node ids are `<kind>:<hash>`, except file nodes which are `file:<path>`.
 * Every node carries `file_path`, so cross-file edges are a plain join.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Edges that say something about architecture. `contains` is skipped: it only
// describes nesting inside one file, which never crosses a module boundary.
const MEANINGFUL_EDGES = new Set(['imports', 'calls', 'references', 'instantiates']);

export function codegraphDbPath(root) {
  return path.join(root, '.codegraph', 'codegraph.db');
}

export function hasCodegraph(root) {
  return fs.existsSync(codegraphDbPath(root));
}

/**
 * @param {string} root project root
 * @param {{ filter?: string }} options `filter` limits to files under a subdir
 */
export function readCodegraphFacts(root, options = {}) {
  const db = new DatabaseSync(codegraphDbPath(root), { readOnly: true });
  try {
    const under = normalizeFilter(options.filter);
    const files = readFiles(db, under);
    const kept = new Set(files.map((file) => file.path));
    const touching = readFileEdges(db, kept);
    return {
      source: 'codegraph',
      files,
      symbols: readExportedSymbols(db, kept),
      // Edges drawn on the map: both ends are in scope.
      edges: touching.filter((edge) => kept.has(edge.from) && kept.has(edge.to)),
      // Edges that only touch the scope from outside. A `--filter lib/voice`
      // map still needs these to know which tests cover it and what breaks
      // downstream when it changes.
      external: touching.filter((edge) => !kept.has(edge.from) || !kept.has(edge.to)),
    };
  } finally {
    db.close();
  }
}

function normalizeFilter(filter) {
  if (!filter) return null;
  const trimmed = filter.replace(/^\.\//, '').replace(/\/+$/, '');
  return trimmed ? `${trimmed}/` : null;
}

function readFiles(db, under) {
  const rows = db
    .prepare(
      `SELECT f.path, f.language, f.size, COUNT(n.id) AS symbol_count
         FROM files f
         LEFT JOIN nodes n ON n.file_path = f.path AND n.kind != 'import'
        GROUP BY f.path
        ORDER BY f.path`,
    )
    .all();
  return rows
    .filter((row) => (under ? row.path.startsWith(under) : true))
    // Files with no parsed symbols (yaml, json, lockfiles) are noise on a code map.
    .filter((row) => Number(row.symbol_count) > 0)
    .map((row) => ({
      path: row.path,
      language: row.language,
      symbolCount: Number(row.symbol_count),
    }));
}

/**
 * Only exported symbols. A module's entrypoints are what other modules can
 * reach; internal helpers would bloat facts.json without helping the grouping.
 */
function readExportedSymbols(db, kept) {
  const rows = db
    .prepare(
      `SELECT name, kind, file_path, start_line, signature
         FROM nodes
        WHERE is_exported = 1 AND kind != 'import'
        ORDER BY file_path, start_line`,
    )
    .all();
  return rows
    .filter((row) => kept.has(row.file_path))
    .map((row) => ({
      name: row.name,
      kind: row.kind,
      file: row.file_path,
      line: Number(row.start_line),
      signature: row.signature || undefined,
    }));
}

/**
 * Collapses symbol-level edges to file-level edges with a weight, so the model
 * reasons about modules instead of 42k individual call sites. Returns every
 * edge with at least one end in scope; the caller splits internal from external.
 */
function readFileEdges(db, kept) {
  const rows = db
    .prepare(
      `SELECT s.file_path AS src, t.file_path AS dst, e.kind AS edge_kind, COUNT(*) AS weight
         FROM edges e
         JOIN nodes s ON s.id = e.source
         JOIN nodes t ON t.id = e.target
        WHERE s.file_path != t.file_path
        GROUP BY src, dst, edge_kind`,
    )
    .all();
  return rows
    .filter((row) => MEANINGFUL_EDGES.has(row.edge_kind))
    .filter((row) => kept.has(row.src) || kept.has(row.dst))
    .map((row) => ({
      from: row.src,
      to: row.dst,
      kind: row.edge_kind,
      weight: Number(row.weight),
    }));
}
