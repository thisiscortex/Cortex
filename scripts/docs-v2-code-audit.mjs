#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const output = path.join(root, 'docv2', 'audit', 'generated', 'code');
const owners = JSON.parse(fs.readFileSync(path.join(root, 'docv2', 'source', 'owners.json'), 'utf8'));
const codeExtensions = new Set(['.c', '.cjs', '.cmd', '.cs', '.css', '.h', '.html', '.js', '.jsx', '.mjs', '.mm', '.pine', '.ps1', '.py', '.scss', '.sh', '.swift', '.ts', '.tsx', '.zsh']);
const jsExtensions = new Set(['.cjs', '.js', '.jsx', '.mjs', '.ts', '.tsx']);
const resolveExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];

function files() {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'buffer' })
    .toString('utf8').split('\0').filter(Boolean)
    .filter((file) => codeExtensions.has(path.extname(file)))
    .filter((file) => !file.startsWith('docv2/audit/generated/'))
    .sort();
}

function isTest(file) {
  return /(^|\/)(tests?|fixtures?|__snapshots__)(\/|\.)/.test(file)
    || /\.(?:test|spec)\.[^.]+$/.test(file)
    || /(^|\/)verify[-/]/.test(file)
    || /(^|\/)verify-[^/]+/.test(file);
}

function ownerFor(file) {
  for (const [pattern, owner] of owners.pathRules) {
    if (new RegExp(pattern, 'i').test(file)) return { owner, rule: `path:${pattern}` };
  }
  const route = file.match(/^app\/api\/([^/]+)\//)?.[1];
  if (route && owners.routeSegments[route]) return { owner: owners.routeSegments[route], rule: `route:${route}` };
  const top = file.split('/')[0];
  if (owners.fallbacks[top]) return { owner: owners.fallbacks[top], rule: `fallback:${top}` };
  return { owner: '', rule: 'unowned' };
}

function localImports(source) {
  const values = new Set();
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /^\s*import\s+['"]([^'"]+)['"]/gm,
  ];
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) values.add(match[1]);
  return [...values].filter((value) => value.startsWith('.') || value.startsWith('@/'));
}

function resolveImport(fromFile, specifier) {
  const base = specifier.startsWith('@/')
    ? path.join(root, specifier.slice(2))
    : path.resolve(root, path.dirname(fromFile), specifier);
  const candidates = [base, ...resolveExtensions.map((ext) => base + ext), ...resolveExtensions.map((ext) => path.join(base, `index${ext}`))];
  const found = candidates.find((candidate) => {
    try { return fs.statSync(candidate).isFile(); } catch { return false; }
  });
  return found ? path.relative(root, found) : '';
}

function declarationCount(source, extension) {
  if (['.py'].includes(extension)) return (source.match(/^\s*(?:async\s+)?(?:def|class)\s+[A-Za-z_][A-Za-z0-9_]*/gm) || []).length;
  if (['.swift'].includes(extension)) return (source.match(/^\s*(?:public\s+|private\s+|internal\s+)?(?:func|class|struct|enum|protocol)\s+[A-Za-z_][A-Za-z0-9_]*/gm) || []).length;
  if (['.c', '.h', '.mm'].includes(extension)) return (source.match(/^\s*(?:static\s+)?[A-Za-z_][\w\s*]+\s+[A-Za-z_][A-Za-z0-9_]*\s*\([^;]*\)\s*\{/gm) || []).length;
  return (source.match(/\b(?:function|class|interface|type|enum)\s+[A-Za-z_$][\w$]*|\b(?:const|let|var)\s+[A-Za-z_$][\w$]*/g) || []).length;
}

function exportedNames(source) {
  const names = new Set();
  for (const match of source.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bmodule\.exports\.([A-Za-z_$][\w$]*)\s*=/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexports\.([A-Za-z_$][\w$]*)\s*=/g)) names.add(match[1]);
  return [...names].sort();
}

function routeMethods(source) {
  return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
    .filter((method) => new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`).test(source));
}

function extractMatches(source, patterns) {
  const values = new Set();
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) if (match[1]) values.add(match[1]);
  return [...values].sort();
}

const records = [];
const ipc = [];
const env = new Map();
const mcpCandidates = [];
let resolvedLocalImports = 0;
let unresolvedLocalImports = 0;

for (const file of files()) {
  const bytes = fs.readFileSync(path.join(root, file));
  const source = bytes.toString('utf8');
  const extension = path.extname(file);
  const owner = ownerFor(file);
  const imports = jsExtensions.has(extension) ? localImports(source) : [];
  const resolved = imports.map((specifier) => ({ specifier, target: resolveImport(file, specifier) }));
  resolvedLocalImports += resolved.filter((entry) => entry.target).length;
  unresolvedLocalImports += resolved.filter((entry) => !entry.target).length;
  const methods = /\/route\.tsx?$/.test(file) ? routeMethods(source) : [];
  const channels = jsExtensions.has(extension) ? extractMatches(source, [
    /\bipcMain\.(?:handle|on|once)\(\s*['"]([^'"]+)['"]/g,
    /\bipcRenderer\.(?:invoke|send|sendSync|on|once)\(\s*['"]([^'"]+)['"]/g,
  ]) : [];
  for (const channel of channels) ipc.push({ channel, file });
  for (const name of extractMatches(source, [/\bprocess\.env\.([A-Z][A-Z0-9_]*)/g, /\bprocess\.env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g])) {
    if (!env.has(name)) env.set(name, new Set());
    env.get(name).add(file);
  }
  if (/mcp|tools\.mjs|cortex-skills/.test(file)) {
    for (const name of extractMatches(source, [/\bname\s*:\s*['"]([a-z][a-z0-9_.:-]{1,100})['"]/g, /\btool\s*:\s*['"]([a-z][a-z0-9_.:-]{1,100})['"]/g])) {
      mcpCandidates.push({ name, file });
    }
  }
  records.push({
    path: file,
    extension,
    bytes: bytes.length,
    lines: source ? (source.match(/\n/g) || []).length + (source.endsWith('\n') ? 0 : 1) : 0,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    test: isTest(file),
    owner: owner.owner,
    ownerRule: owner.rule,
    declarations: declarationCount(source, extension),
    exports: jsExtensions.has(extension) ? exportedNames(source) : [],
    imports: resolved,
    routeMethods: methods,
  });
}

fs.mkdirSync(output, { recursive: true });
const byOwner = new Map();
for (const record of records) {
  const key = record.owner || '(unowned)';
  const row = byOwner.get(key) || { files: 0, lines: 0, tests: 0, fallback: 0 };
  row.files += 1;
  row.lines += record.lines;
  row.tests += record.test ? 1 : 0;
  row.fallback += record.ownerRule.startsWith('fallback:') ? 1 : 0;
  byOwner.set(key, row);
}
const summary = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  codeFiles: records.length,
  codeLines: records.reduce((sum, record) => sum + record.lines, 0),
  testFiles: records.filter((record) => record.test).length,
  routeFiles: records.filter((record) => record.routeMethods.length).length,
  unownedFiles: records.filter((record) => !record.owner).length,
  fallbackOwnedFiles: records.filter((record) => record.ownerRule.startsWith('fallback:')).length,
  localImports: { resolved: resolvedLocalImports, unresolved: unresolvedLocalImports },
  declarations: records.reduce((sum, record) => sum + record.declarations, 0),
  exports: records.reduce((sum, record) => sum + record.exports.length, 0),
  ipcChannelOccurrences: ipc.length,
  environmentVariables: env.size,
  mcpToolCandidates: mcpCandidates.length,
};
fs.writeFileSync(path.join(output, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

const codeTsv = [
  'path\textension\tlines\tbytes\tsha256\ttest\towner\towner_rule\tdeclarations\texports\tlocal_imports\tunresolved_local_imports\troute_methods',
  ...records.map((record) => [record.path, record.extension, record.lines, record.bytes, record.sha256, record.test ? 'yes' : 'no', record.owner, record.ownerRule, record.declarations, record.exports.length, record.imports.length, record.imports.filter((entry) => !entry.target).length, record.routeMethods.join(',')].join('\t')),
].join('\n');
fs.writeFileSync(path.join(output, 'files.tsv'), `${codeTsv}\n`);

const ownerMarkdown = [
  '# Generated code owner coverage', '',
  '> Every code file was read, hashed and assigned through `docv2/source/owners.json`.', '',
  `Code files: ${summary.codeFiles}; lines: ${summary.codeLines}; unowned: ${summary.unownedFiles}; generic fallback: ${summary.fallbackOwnedFiles}.`, '',
  '| Owner doc | Files | Lines | Tests/fixtures | Generic fallback |', '| --- | ---: | ---: | ---: | ---: |',
  ...[...byOwner.entries()].sort((a, b) => b[1].lines - a[1].lines).map(([owner, row]) => `| \`${owner}\` | ${row.files} | ${row.lines} | ${row.tests} | ${row.fallback} |`), '',
].join('\n');
fs.writeFileSync(path.join(output, 'owners.md'), ownerMarkdown);

const routes = records.filter((record) => record.routeMethods.length).map((record) => ({
  route: `/${record.path.replace(/^app\//, '').replace(/\/route\.ts$/, '')}`,
  ...record,
}));
fs.writeFileSync(path.join(output, 'route-owners.md'), [
  '# Generated route owners', '',
  '| Route | Methods | Owner | Source |', '| --- | --- | --- | --- |',
  ...routes.map((route) => `| \`${route.route}\` | ${route.routeMethods.join(', ')} | \`${route.owner}\` | \`${route.path}\` |`), '',
].join('\n'));

const uniqueIpc = new Map();
for (const entry of ipc) {
  if (!uniqueIpc.has(entry.channel)) uniqueIpc.set(entry.channel, new Set());
  uniqueIpc.get(entry.channel).add(entry.file);
}
fs.writeFileSync(path.join(output, 'ipc-channels.md'), [
  '# Generated Electron IPC channel evidence', '',
  '> Static literal extraction. Dynamic channel construction requires owner review.', '',
  '| Channel | Files |', '| --- | --- |',
  ...[...uniqueIpc.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([channel, sourceFiles]) => `| \`${channel}\` | ${[...sourceFiles].map((file) => `\`${file}\``).join('<br>')} |`), '',
].join('\n'));

fs.writeFileSync(path.join(output, 'environment-variables.md'), [
  '# Generated environment-variable evidence', '',
  '> Static `process.env` extraction; shell/native variables require their owning source review.', '',
  '| Variable | Files |', '| --- | --- |',
  ...[...env.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, sourceFiles]) => `| \`${name}\` | ${[...sourceFiles].slice(0, 12).map((file) => `\`${file}\``).join('<br>')}${sourceFiles.size > 12 ? `<br>… ${sourceFiles.size - 12} more` : ''} |`), '',
].join('\n'));

const mcpGrouped = new Map();
for (const entry of mcpCandidates) {
  if (!mcpGrouped.has(entry.name)) mcpGrouped.set(entry.name, new Set());
  mcpGrouped.get(entry.name).add(entry.file);
}
fs.writeFileSync(path.join(output, 'mcp-tool-candidates.md'), [
  '# Generated MCP/tool-name candidates', '',
  '> Static literal candidates from MCP/tool source. Review schemas in the named source before editing.', '',
  '| Name | Files |', '| --- | --- |',
  ...[...mcpGrouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, sourceFiles]) => `| \`${name}\` | ${[...sourceFiles].slice(0, 8).map((file) => `\`${file}\``).join('<br>')}${sourceFiles.size > 8 ? `<br>… ${sourceFiles.size - 8} more` : ''} |`), '',
].join('\n'));

const unresolved = records.flatMap((record) => record.imports.filter((entry) => !entry.target).map((entry) => ({ file: record.path, specifier: entry.specifier })));
fs.writeFileSync(path.join(output, 'unresolved-local-imports.tsv'), `file\tspecifier\n${unresolved.map((entry) => `${entry.file}\t${entry.specifier}`).join('\n')}\n`);

console.log(JSON.stringify(summary, null, 2));
