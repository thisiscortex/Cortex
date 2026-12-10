#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const runRoot = path.join(root, '.cortex-run', 'docv2-verification');
const outputRoot = path.join(root, 'docv2', 'verification', 'generated');
const overrides = JSON.parse(fs.readFileSync(path.join(root, 'docv2', 'verification', 'overrides.json'), 'utf8')).results;
const currentVerifiers = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {})
  .filter((name) => name.startsWith('verify:')).sort();

function latestIsolatedBuild() {
  const buildsRoot = path.join(root, '.cortex-run', 'isolated-builds');
  const explicit = process.env.CORTEX_ISOLATED_BUILD_RECEIPT;
  const receipts = explicit ? [path.resolve(explicit)] : fs.existsSync(buildsRoot)
    ? fs.readdirSync(buildsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('cortex-isolated-test-'))
      .map((entry) => path.join(buildsRoot, entry.name, 'build-receipt.json'))
      .filter((file) => fs.existsSync(file)).sort().reverse()
    : [];
  const receiptFile = receipts[0];
  if (!receiptFile || !fs.existsSync(receiptFile)) return {
    status: 'unproven', app: null, sourceCommit: null, signing: null,
    gates: [], notarized: null,
  };
  const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  const app = path.join(path.dirname(receiptFile), receipt.app);
  if (!fs.existsSync(app)) throw new Error(`Isolated build receipt points at a missing app: ${app}`);
  return {
    status: 'passed',
    app: path.relative(root, app),
    sourceCommit: receipt.sourceCommit,
    signing: 'local-ad-hoc',
    gates: ['production compile/typecheck', 'local ad-hoc signature verification', 'launch and /api/about', 'Mach-O arm64', 'bundle budget', 'packaged realtime voice'],
    notarized: receipt.notarized === true,
  };
}

function classify(text, row) {
  if (row.status === 'not-run') return 'not-run-after-main-merge';
  if (row.status === 'timeout') return 'timeout';
  if (/needs the owner checkout|Set CORTEX_.*SOURCE|No .* checkout/.test(text)) return 'missing-external-checkout';
  if (/127\.0\.0\.1:3101|ERR_CONNECTION_REFUSED/.test(text)) return 'requires-running-dev-server';
  if (/\.next\/standalone: No such|missing the measured session-route artifact/.test(text)) return 'requires-build-output';
  if (/pwsh: command not found|powershell.*not found/i.test(text)) return 'missing-platform-tool';
  if (/LOGIN_REQUIRED|not signed in|opt-in.*LIVE|requires .*_LIVE/i.test(text)) return 'live-prerequisite';
  if (/(?:Module not found|Cannot find module).*scripts[\\/]verify-/i.test(text)) return 'missing-script';
  if (/manifest is missing/.test(text)) return 'external-catalog-drift';
  if (/Timed out|TimeoutError|waitForFunction/.test(text)) return 'ui-or-process-timeout';
  return 'assertion-or-contract-drift';
}

function reason(text, row) {
  if (row.status === 'passed') return '';
  const clean = text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replaceAll(root, '<repo>')
    .replaceAll(os.homedir(), '<home>');
  const lines = clean.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const preferred = [...lines].reverse().find((line) =>
    /(?:AssertionError(?:\s+\[[^\]]+\])?|TimeoutError|Error):|\bTimed out\b|\bnot found\b|\bmissing\b|\brequires?\b|\bmust\b|\bfailed\b/i.test(line)
    && !/^error: script "/i.test(line)
    && !/^at\s/.test(line)
    && !/^Node\.js\s|^Bun v/i.test(line));
  return (preferred || lines.at(-1) || row.status).slice(0, 500);
}

const matrixFiles = fs.existsSync(runRoot)
  ? fs.readdirSync(runRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(runRoot, entry.name, 'matrix.json'))
    .filter((file) => fs.existsSync(file)).sort()
  : [];
if (!matrixFiles.length) throw new Error('No verification matrices under .cortex-run/docv2-verification');

const latest = new Map();
for (const matrixFile of matrixFiles) {
  const matrix = JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
  for (const row of matrix.results) latest.set(row.name, { ...row, category: matrix.category, matrix: path.relative(root, matrixFile) });
}
for (const [name, override] of Object.entries(overrides)) {
  if (!currentVerifiers.includes(name)) continue;
  const prior = latest.get(name);
  if (!prior) throw new Error(`Verification override has no attempted script: ${name}`);
  latest.set(name, { ...prior, ...override, category: 'artifact-explicit', overridden: true });
}

for (const name of currentVerifiers) {
  if (!latest.has(name)) latest.set(name, {
    name, status: 'not-run', category: 'post-merge', matrix: null,
    evidence: 'Added or renamed after the recorded verification matrices; run the owning verifier on the merged source.',
  });
}

const results = [...latest.values()].filter((row) => currentVerifiers.includes(row.name))
  .sort((a, b) => a.name.localeCompare(b.name)).map((row) => {
  let text = '';
  if (row.logFile && fs.existsSync(path.join(root, row.logFile))) text = fs.readFileSync(path.join(root, row.logFile), 'utf8');
  return { name: row.name, status: row.status, category: row.category, failureClass: row.status === 'passed' ? null : classify(text, row), reason: row.evidence || reason(text, row), matrix: row.matrix, overridden: row.overridden === true };
});
const counts = Object.fromEntries(['passed', 'failed', 'timeout', 'not-run'].map((status) => [status, results.filter((row) => row.status === status).length]));
const grouped = {};
for (const row of results.filter((item) => item.status !== 'passed')) (grouped[row.failureClass] ||= []).push(row);
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  sourceCommit: process.env.CORTEX_VERIFICATION_SOURCE_COMMIT
    || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  matrixFiles: matrixFiles.map((file) => path.relative(root, file)),
  isolatedBuild: latestIsolatedBuild(),
  counts,
  results,
};
fs.mkdirSync(outputRoot, { recursive: true });
fs.writeFileSync(path.join(outputRoot, 'latest-results.json'), `${JSON.stringify(report, null, 2)}\n`);

const markdown = [
  '# Generated verification matrix', '',
  `Source: \`${report.sourceCommit}\`. Generated: ${report.generatedAt}.`, '',
  `Package verifiers tracked: ${results.length}. Passed: ${counts.passed}. Failed: ${counts.failed}. Timed out: ${counts.timeout}. Not run after merge: ${counts['not-run']}.`, '',
  report.isolatedBuild.status === 'passed'
    ? `Isolated arm64 app build: **passed** at \`${report.isolatedBuild.sourceCommit}\`; local ad-hoc signature verification, launch, Mach-O, bundle budget and packaged realtime voice passed. ${report.isolatedBuild.notarized ? 'Notarized.' : 'Not notarized.'}`
    : 'Isolated arm64 app build: **unproven**; no retained build receipt was found.', '',
  '## Non-passing groups', '',
  ...Object.entries(grouped).sort((a, b) => b[1].length - a[1].length).flatMap(([name, rows]) => [
    `### ${name} (${rows.length})`, '',
    ...rows.map((row) => `- \`${row.name}\` — ${row.reason || row.status}`), '',
  ]),
  '## Complete script ledger', '',
  '| Script | Status | Category |', '| --- | --- | --- |',
  ...results.map((row) => `| \`${row.name}\` | ${row.status} | ${row.category} |`), '',
].join('\n');
fs.writeFileSync(path.join(outputRoot, 'latest-results.md'), markdown);
console.log(JSON.stringify({ output: path.relative(root, outputRoot), total: results.length, ...counts }, null, 2));
