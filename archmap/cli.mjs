#!/usr/bin/env node
/**
 * archmap — an interactive code map that a model writes but cannot fake.
 *
 *   archmap scan   [--since <ref>] [--filter <dir>]   -> .archmap/facts.json
 *   archmap verify [ir.json]                          -> exit 1 with reasons
 *   archmap render [ir.json] -o map.html              -> standalone HTML
 *   archmap build  [ir.json]                          -> verify then render
 *
 * Zero dependencies: any engine that can run a shell command can run this.
 */
import './lib/quiet.mjs'; // must stay first — see the note in quiet.mjs
import fs from 'node:fs';
import path from 'node:path';
import { buildFacts } from './lib/facts.mjs';
import { DEFAULT_MIN_COVERAGE, verify } from './lib/verify.mjs';
import { render } from './lib/render.mjs';

const USAGE = `archmap — interactive code map with a grounding gate

Usage:
  archmap scan   [options]            Write .archmap/facts.json from the codebase
  archmap verify [ir.json] [options]  Check an architecture IR against the facts
  archmap render [ir.json] [options]  Render a validated IR to standalone HTML
  archmap build  [ir.json] [options]  verify + render in one step

Options:
  -C, --root <dir>        Project root (default: cwd)
      --since <ref>       Mark files changed since a git ref (e.g. main, HEAD~5)
      --filter <dir>      Limit the scan to files under a directory
      --source <kind>     "codegraph" (default when indexed) or "fallback"
      --impact-depth <n>  How far to propagate blast radius (default 2)
      --min-coverage <n>  Fail below this % of files covered (default ${DEFAULT_MIN_COVERAGE})
      --facts <file>      Facts file to read (default .archmap/facts.json)
  -o, --out <file>        HTML output (default .archmap/map.html)
      --json              Machine-readable output for scan/verify
  -h, --help              Show this help
`;

main(process.argv.slice(2));

function main(argv) {
  const { command, positional, flags } = parseArgs(argv);

  if (flags.help || !command) {
    process.stdout.write(USAGE);
    process.exit(command ? 0 : 1);
  }

  const root = path.resolve(flags.root || process.cwd());
  const outDir = path.join(root, '.archmap');
  const factsFile = flags.facts ? path.resolve(flags.facts) : path.join(outDir, 'facts.json');
  const irFile = path.resolve(positional[0] || path.join(outDir, 'ir.json'));
  const htmlFile = path.resolve(flags.out || path.join(outDir, 'map.html'));

  try {
    if (command === 'scan') return runScan({ root, outDir, factsFile, flags });
    if (command === 'verify') return runVerify({ factsFile, irFile, flags });
    if (command === 'render') return runRender({ factsFile, irFile, htmlFile, outDir, flags, gate: false });
    if (command === 'build') return runRender({ factsFile, irFile, htmlFile, outDir, flags, gate: true });
    fail(`unknown command "${command}".\n\n${USAGE}`);
  } catch (error) {
    fail(error && error.message ? error.message : String(error));
  }
}

function runScan({ root, outDir, factsFile, flags }) {
  const facts = buildFacts(root, {
    since: flags.since,
    filter: flags.filter,
    source: flags.source,
    impactDepth: flags['impact-depth'] ? Number(flags['impact-depth']) : undefined,
  });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(factsFile, `${JSON.stringify(facts, null, 2)}\n`, 'utf8');

  if (flags.json) {
    process.stdout.write(`${JSON.stringify({ factsFile, ...facts.stats, source: facts.source }, null, 2)}\n`);
    return;
  }

  const lines = [
    `Wrote ${rel(factsFile)}`,
    `  source     ${facts.source}${facts.source === 'fallback' ? ' (no CodeGraph index — structure is coarser)' : ''}`,
    `  files      ${facts.stats.files}`,
    `  symbols    ${facts.stats.symbols} exported`,
    `  edges      ${facts.stats.edges} cross-file`,
  ];
  if (facts.diff) {
    lines.push(`  changed    ${facts.diff.changedFiles.length} file(s) since ${facts.diff.since}`);
    lines.push(`  impacted   ${facts.diff.impactedFiles.length} file(s) downstream`);
  }
  if (facts.filter) lines.push(`  filter     ${facts.filter}`);
  process.stdout.write(`${lines.join('\n')}\n`);
}

function runVerify({ factsFile, irFile, flags }) {
  const { facts, ir } = load(factsFile, irFile);
  const result = verify(ir, facts, {
    minCoverage: flags['min-coverage'] !== undefined ? Number(flags['min-coverage']) : undefined,
  });

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.ok ? 0 : 1);
  }

  report(result, irFile);
  process.exit(result.ok ? 0 : 1);
}

function runRender({ factsFile, irFile, htmlFile, outDir, flags, gate }) {
  const { facts, ir } = load(factsFile, irFile);

  if (gate) {
    const result = verify(ir, facts, {
      minCoverage: flags['min-coverage'] !== undefined ? Number(flags['min-coverage']) : undefined,
    });
    report(result, irFile);
    if (!result.ok) process.exit(1);
  }

  fs.mkdirSync(path.dirname(htmlFile) === outDir ? outDir : path.dirname(htmlFile), { recursive: true });
  fs.writeFileSync(htmlFile, render(ir, facts), 'utf8');
  process.stdout.write(`Wrote ${rel(htmlFile)}\n`);
}

function load(factsFile, irFile) {
  if (!fs.existsSync(factsFile)) {
    fail(`no facts at ${rel(factsFile)} — run \`archmap scan\` first.`);
  }
  if (!fs.existsSync(irFile)) {
    fail(`no architecture IR at ${rel(irFile)} — write one against archmap/schema/architecture.schema.json.`);
  }
  return {
    facts: readJson(factsFile),
    ir: readJson(irFile),
  };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${rel(file)} is not valid JSON: ${error.message}`);
  }
}

function report(result, irFile) {
  if (result.coverage) {
    const { coveredFiles, totalFiles, percent } = result.coverage;
    process.stdout.write(`Coverage: ${coveredFiles}/${totalFiles} files (${percent}%)\n`);
  }

  if (result.ok) {
    process.stdout.write(`OK — ${rel(irFile)} is grounded in the facts.\n`);
    return;
  }

  const byRule = new Map();
  for (const error of result.errors) {
    if (!byRule.has(error.rule)) byRule.set(error.rule, []);
    byRule.get(error.rule).push(error);
  }

  process.stderr.write(`\n${result.errors.length} problem(s) in ${rel(irFile)}:\n\n`);
  for (const [rule, errors] of byRule) {
    process.stderr.write(`${rule}\n`);
    for (const error of errors) {
      process.stderr.write(`  ${error.at}: ${error.message}\n`);
      if (error.fix) process.stderr.write(`    -> ${error.fix}\n`);
    }
    process.stderr.write('\n');
  }
}

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  let command = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
    } else if (arg === '--json') {
      flags.json = true;
    } else if (arg === '-o' || arg === '--out') {
      flags.out = argv[++i];
    } else if (arg === '-C' || arg === '--root') {
      flags.root = argv[++i];
    } else if (arg.startsWith('--')) {
      const [name, inline] = arg.slice(2).split('=');
      flags[name] = inline !== undefined ? inline : argv[++i];
    } else if (!command) {
      command = arg;
    } else {
      positional.push(arg);
    }
  }

  return { command, positional, flags };
}

function rel(file) {
  return path.relative(process.cwd(), file) || file;
}

function fail(message) {
  process.stderr.write(`archmap: ${message}\n`);
  process.exit(1);
}
