#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const generatedDir = path.join(root, 'docv2', 'audit', 'generated');
const legacyDocs = [
  'docs/FEATURES.md',
  'docs/ARCHITECTURE.md',
  'docs/PROVIDERS.md',
  'docs/INTERFACES.md',
  'docs/CODEBASE_MAP.md',
  'docs/DATA_AND_STATE.md',
];
const codeExtensions = new Set([
  '.c', '.cjs', '.cmd', '.cs', '.h', '.js', '.jsx', '.mjs', '.mm', '.ps1',
  '.py', '.sh', '.swift', '.ts', '.tsx', '.zsh',
]);
const binaryExtensions = new Set([
  '.AXe', '.dmg', '.icns', '.jpeg', '.jpg', '.lock', '.png', '.safetensors',
  '.snap', '.wav', '.webp', '.woff2', '.zip',
]);
const httpMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function gitFiles() {
  const output = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'buffer' },
  );
  return output.toString('utf8').split('\0')
    .filter(Boolean)
    .filter((file) => !file.startsWith('docv2/audit/generated/'))
    .sort();
}

function isBinary(file, bytes) {
  if (binaryExtensions.has(path.extname(file))) return true;
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192));
  return sample.includes(0);
}

function lineCount(text) {
  if (!text.length) return 0;
  return (text.match(/\n/g) || []).length + (text.endsWith('\n') ? 0 : 1);
}

function isTestPath(file) {
  return /(^|\/)(tests?|fixtures?|__snapshots__)(\/|\.)/.test(file)
    || /\.(?:test|spec)\.[^.]+$/.test(file)
    || /(^|\/)verify[-/]/.test(file)
    || /(^|\/)verify-[^/]+/.test(file);
}

function classify(file, binary) {
  if (file.startsWith('docv2/')) return 'doc-v2';
  if (file.startsWith('docs/')) return 'legacy-doc';
  if (file.startsWith('plans/')) return 'plan-or-history';
  if (file.startsWith('cortex_knowledge/')) return 'generated-knowledge';
  if (file.startsWith('dist/')) return 'built-artifact';
  if (binary) return 'binary-asset';
  if (isTestPath(file)) return 'test-or-fixture';
  if (file.startsWith('scripts/')) return 'verification-build-or-sidecar';
  if (file.startsWith('addons/')) return 'bundled-addon';
  if (codeExtensions.has(path.extname(file))) return 'runtime-source';
  if (/\.(?:json|jsonl|ndjson|ya?ml|toml|xml|plist)$/.test(file)) return 'data-or-config';
  if (/\.(?:css|html|md|txt|csv)$/.test(file)) return 'text-asset-or-doc';
  return 'config-or-asset';
}

function routePath(file) {
  return `/${file.replace(/^app\//, '').replace(/\/route\.ts$/, '')}`;
}

function routeMethods(source) {
  return httpMethods.filter((method) => new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`).test(source));
}

const legacyText = legacyDocs
  .filter((file) => fs.existsSync(path.join(root, file)))
  .map((file) => fs.readFileSync(path.join(root, file), 'utf8'))
  .join('\n');

const records = [];
for (const file of gitFiles()) {
  const absolute = path.join(root, file);
  if (!fs.existsSync(absolute)) continue;
  const stat = fs.lstatSync(absolute);
  if (!stat.isFile()) continue;
  const bytes = fs.readFileSync(absolute);
  const binary = isBinary(file, bytes);
  const text = binary ? '' : bytes.toString('utf8');
  records.push({
    path: file,
    bytes: bytes.length,
    lines: binary ? null : lineCount(text),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    kind: classify(file, binary),
    legacyExactPath: legacyText.includes(file),
  });
}

const routes = records
  .filter((record) => /^app\/api\/.+\/route\.ts$/.test(record.path))
  .map((record) => {
    const source = fs.readFileSync(path.join(root, record.path), 'utf8');
    const route = routePath(record.path);
    return {
      file: record.path,
      route,
      methods: routeMethods(source),
      legacyDocumented: legacyText.includes(route),
    };
  });

const implementation = records.filter((record) => (
  record.kind === 'runtime-source'
  || record.kind === 'verification-build-or-sidecar'
  || record.kind === 'bundled-addon'
) && !isTestPath(record.path));
const byKind = Object.fromEntries(
  [...new Set(records.map((record) => record.kind))].sort().map((kind) => [
    kind,
    records.filter((record) => record.kind === kind).length,
  ]),
);
const byTopLevel = {};
for (const record of records) {
  const top = record.path.split('/')[0];
  const row = byTopLevel[top] ?? { files: 0, textLines: 0, bytes: 0 };
  row.files += 1;
  row.textLines += record.lines ?? 0;
  row.bytes += record.bytes;
  byTopLevel[top] = row;
}

const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  gitHead: process.env.CORTEX_AUDIT_SOURCE_COMMIT
    || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  scope: 'git tracked plus untracked non-ignored regular files; generated audit output excluded',
  files: records.length,
  textLines: records.reduce((total, record) => total + (record.lines ?? 0), 0),
  bytes: records.reduce((total, record) => total + record.bytes, 0),
  implementationFiles: implementation.length,
  implementationExactPathMentionedByLegacyDocs: implementation.filter((record) => record.legacyExactPath).length,
  routes: routes.length,
  routesWithDetectedMethods: routes.filter((route) => route.methods.length > 0).length,
  routesMentionedByLegacyDocs: routes.filter((route) => route.legacyDocumented).length,
  byKind,
  byTopLevel,
};

fs.mkdirSync(generatedDir, { recursive: true });
fs.writeFileSync(
  path.join(generatedDir, 'summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
);

const tsv = [
  ['path', 'kind', 'bytes', 'lines', 'sha256', 'legacy_exact_path'].join('\t'),
  ...records.map((record) => [
    record.path,
    record.kind,
    record.bytes,
    record.lines ?? '',
    record.sha256,
    record.legacyExactPath ? 'yes' : 'no',
  ].join('\t')),
].join('\n');
fs.writeFileSync(path.join(generatedDir, 'file-inventory.tsv'), `${tsv}\n`);

const routeMarkdown = [
  '# Generated HTTP route inventory',
  '',
  '> Generated by `node scripts/docs-v2-audit.mjs`. Do not edit by hand.',
  '',
  `Routes: ${routes.length}. Legacy docs mention exact route text for ${routes.filter((route) => route.legacyDocumented).length}.`,
  '',
  '| Route | Methods detected | Source | Legacy exact text |',
  '| --- | --- | --- | --- |',
  ...routes.map((route) => `| \`${route.route}\` | ${route.methods.join(', ') || 'indirect/unknown'} | \`${route.file}\` | ${route.legacyDocumented ? 'yes' : 'no'} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(generatedDir, 'http-routes.md'), routeMarkdown);

const missingRoutes = routes.filter((route) => !route.legacyDocumented);
const gapsMarkdown = [
  '# Generated legacy documentation gaps',
  '',
  '> Generated by `node scripts/docs-v2-audit.mjs`. Exact-path absence is a routing signal, not proof that behavior is undocumented in prose.',
  '',
  `Implementation files without an exact path mention in the six legacy core docs: ${implementation.filter((record) => !record.legacyExactPath).length}.`,
  '',
  `HTTP routes without their exact route text in the six legacy core docs: ${missingRoutes.length}.`,
  '',
  ...missingRoutes.map((route) => `- \`${route.route}\` — \`${route.file}\``),
  '',
].join('\n');
fs.writeFileSync(path.join(generatedDir, 'legacy-gaps.md'), gapsMarkdown);

console.log(JSON.stringify(summary, null, 2));
