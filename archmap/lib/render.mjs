/**
 * Turns a validated IR plus the facts into one self-contained HTML file.
 *
 * The renderer is deliberately dumb about meaning and strict about provenance:
 * the diff flags, the related tests and the evidence lines are all derived from
 * facts.json here, not copied from whatever the model wrote.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(HERE, '..', 'assets', 'template.html');

const MAX_EVIDENCE = 6;

export function render(ir, facts) {
  const template = fs.readFileSync(TEMPLATE, 'utf8');
  const data = buildViewModel(ir, facts);

  return template
    .replace('__TITLE__', escapeHtml(ir.title))
    // Embedded in a <script type="application/json">, so the only sequence that
    // can break out is a literal `</script`.
    .replace('__DATA__', JSON.stringify(data).replace(/<\//g, '<\\/'));
}

function buildViewModel(ir, facts) {
  const changed = new Set(facts.diff ? facts.diff.changedFiles : []);
  const impacted = new Set(facts.diff ? facts.diff.impactedFiles : []);
  const groups = [...ir.groups].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const nodeFiles = new Map(ir.nodes.map((node) => [node.id, node.files]));

  return {
    title: ir.title,
    subtitle: ir.subtitle || describeScope(facts),
    groups: groups.map((group) => ({ id: group.id, title: group.title, description: group.description || '' })),
    nodes: ir.nodes.map((node) => ({
      id: node.id,
      title: node.title,
      group: node.group,
      kind: node.kind,
      description: node.description,
      files: node.files,
      entrypoints: node.entrypoints || [],
      constraints: node.constraints || [],
      changed: node.files.some((file) => changed.has(file)),
      impacted: node.files.some((file) => impacted.has(file)),
      evidence: evidenceFor(node, facts),
    })),
    edges: (ir.edges || []).map((edge) => ({
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      label: edge.label || labelFor(edge, nodeFiles, facts),
      inferred: Boolean(edge.inferred),
      evidence: edge.evidence || '',
    })),
    flows: (ir.flows || []).map((flow) => ({
      id: flow.id,
      title: flow.title,
      description: flow.description || '',
      steps: flow.steps,
    })),
    facts: {
      source: facts.source,
      generatedAt: facts.generatedAt,
      tests: pickTests(ir, facts),
      diff: facts.diff ? { since: facts.diff.since } : null,
    },
  };
}

/**
 * Real exported symbols with their file and line, straight from the index —
 * the part of the panel the model had no hand in.
 */
function evidenceFor(node, facts) {
  const own = new Set(node.files);
  return facts.symbols
    .filter((symbol) => own.has(symbol.file))
    .filter((symbol) => !node.entrypoints || !node.entrypoints.length || node.entrypoints.includes(symbol.name))
    .slice(0, MAX_EVIDENCE)
    .map((symbol) => `${symbol.file}:${symbol.line}\n${symbol.kind} ${symbol.name}`);
}

/** Names an edge after the strongest real relationship behind it. */
function labelFor(edge, nodeFiles, facts) {
  const from = new Set(nodeFiles.get(edge.from) || []);
  const to = new Set(nodeFiles.get(edge.to) || []);
  const matching = facts.edges.filter((real) => from.has(real.from) && to.has(real.to));
  if (!matching.length) return edge.kind;

  const weights = new Map();
  for (const real of matching) weights.set(real.kind, (weights.get(real.kind) || 0) + real.weight);
  return [...weights.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** Only the test mapping for files that actually appear on the map. */
function pickTests(ir, facts) {
  const onMap = new Set(ir.nodes.flatMap((node) => node.files));
  return Object.fromEntries(
    Object.entries(facts.tests).filter(([file]) => onMap.has(file)),
  );
}

function describeScope(facts) {
  const scope = facts.filter ? `${facts.filter} · ` : '';
  const diff = facts.diff ? ` · diff vs ${facts.diff.since}` : '';
  return `${scope}${facts.stats.files} files · ${facts.source}${diff}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}
