#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const docsRoot = path.join(root, 'docv2');
const errors = [];

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  });
}

const markdown = walk(docsRoot).filter((file) => file.endsWith('.md'));
for (const file of markdown) {
  const relative = path.relative(root, file);
  const source = fs.readFileSync(file, 'utf8');
  const lines = source.split('\n').length - (source.endsWith('\n') ? 1 : 0);
  const generatedReference = relative.startsWith('docv2/reference/legacy/');
  const generatedVerification = relative.startsWith('docv2/verification/generated/');
  if (!relative.startsWith('docv2/audit/generated/') && !generatedReference && !generatedVerification && lines > 250) {
    errors.push(`${relative}: ${lines} lines exceeds the 250-line hand-written limit`);
  }
  if (!generatedReference && !generatedVerification) {
    for (const match of source.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
      const href = match[1].trim().replace(/^<|>$/g, '');
      if (!href || /^(?:https?:|mailto:|#)/.test(href)) continue;
      const target = path.resolve(path.dirname(file), decodeURIComponent(href.split('#')[0]));
      if (!fs.existsSync(target)) errors.push(`${relative}: broken link ${href}`);
    }
  }
  if (!relative.startsWith('docv2/audit/') && !generatedReference && !generatedVerification) {
    for (const match of source.matchAll(/`((?:app|components|lib|electron|scripts|native|packages|products|cortex-skills|docs|plans)\/[^`\n]+)`/g)) {
      const referenced = match[1];
      if (/[ *{}<>|]/.test(referenced) || referenced.endsWith('/')) continue;
      if (!fs.existsSync(path.join(root, referenced))) {
        errors.push(`${relative}: missing exact source path ${referenced}`);
      }
    }
  }
}

const featureRoot = path.join(docsRoot, 'features');
const featureCatalog = fs.readFileSync(path.join(featureRoot, 'README.md'), 'utf8');
const featureFiles = walk(featureRoot).filter((file) => file.endsWith('.md') && path.basename(file) !== 'README.md');
for (const file of featureFiles) {
  const relative = path.relative(featureRoot, file).split(path.sep).join('/');
  const source = fs.readFileSync(file, 'utf8');
  if (!/^Owners:/m.test(source)) errors.push(`feature card missing Owners: docv2/features/${relative}`);
  if (!/^Verify:/m.test(source)) errors.push(`feature card missing Verify: docv2/features/${relative}`);
  if (!/`(?:app|components|lib|electron|scripts|native|packages|products|cortex-skills)\//.test(source)) {
    errors.push(`feature card has no implementation source path: docv2/features/${relative}`);
  }
  const link = `(${relative})`;
  const occurrences = featureCatalog.split(link).length - 1;
  if (occurrences !== 1) errors.push(`feature catalog must link exactly once to ${relative}: found ${occurrences}`);
}

const legacyManifestPath = path.join(docsRoot, 'reference', 'legacy', 'manifest.json');
const legacyManifest = JSON.parse(fs.readFileSync(legacyManifestPath, 'utf8'));
for (const entry of legacyManifest.sources) {
  const sourceBytes = fs.readFileSync(path.join(root, entry.source));
  const chunks = entry.chunks.map((chunk) => fs.readFileSync(path.join(root, chunk.path)));
  const reconstructed = Buffer.concat(chunks);
  if (sourceBytes.length !== reconstructed.length || !sourceBytes.equals(reconstructed)) {
    errors.push(`lossless legacy reconstruction mismatch: ${entry.source}`);
  }
  const sourceHash = createHash('sha256').update(sourceBytes).digest('hex');
  const reconstructedHash = createHash('sha256').update(reconstructed).digest('hex');
  if (sourceHash !== entry.sha256 || reconstructedHash !== entry.reconstructedSha256) {
    errors.push(`legacy hash mismatch: ${entry.source}`);
  }
  if (entry.chunks.some((chunk) => chunk.lines > legacyManifest.maxLinesPerChunk)) {
    errors.push(`legacy chunk exceeds ${legacyManifest.maxLinesPerChunk} lines: ${entry.source}`);
  }
}

const providerMatrix = fs.readFileSync(path.join(docsRoot, 'providers', 'context-matrix.md'), 'utf8');
for (const backend of ['Claude', 'Codex', 'Meta API', 'Local', 'Antigravity', 'Grok', 'Kimi', 'Muse subscription']) {
  if (!providerMatrix.includes(`| ${backend} |`)) errors.push(`context matrix missing backend row: ${backend}`);
}
const providerCatalog = fs.readFileSync(path.join(docsRoot, 'providers', 'README.md'), 'utf8');
for (const name of ['claude', 'codex', 'meta-api', 'meta-muse', 'local', 'antigravity', 'grok', 'kimi', 'web-sources']) {
  const relative = `${name}.md`;
  const source = fs.readFileSync(path.join(docsRoot, 'providers', relative), 'utf8');
  if (!/^## Read before editing/m.test(source)) errors.push(`provider card missing Read before editing: ${relative}`);
  if (!/^## Verify/m.test(source)) errors.push(`provider card missing Verify: ${relative}`);
  if (!/`(?:app|components|lib|electron|scripts)\//.test(source)) errors.push(`provider card has no implementation source path: ${relative}`);
  const occurrences = providerCatalog.split(`(${relative})`).length - 1;
  if (occurrences !== 1) errors.push(`provider catalog must link exactly once to ${relative}: found ${occurrences}`);
}

const codeSummary = JSON.parse(fs.readFileSync(path.join(docsRoot, 'audit', 'generated', 'code', 'summary.json'), 'utf8'));
const apiRouteDoc = fs.readFileSync(path.join(docsRoot, 'features', 'system', 'api-routes.md'), 'utf8');
if (!apiRouteDoc.includes(`detects ${codeSummary.routeFiles} route files`)) {
  errors.push(`API route card count is stale: expected ${codeSummary.routeFiles}`);
}
const codeRows = fs.readFileSync(path.join(docsRoot, 'audit', 'generated', 'code', 'files.tsv'), 'utf8')
  .trimEnd().split('\n').slice(1).map((line) => {
    const columns = line.split('\t');
    return { path: columns[0], sha256: columns[4], owner: columns[6] };
  });
if (codeRows.length !== codeSummary.codeFiles) errors.push(`code audit row mismatch: ${codeRows.length} != ${codeSummary.codeFiles}`);
if (codeSummary.unownedFiles !== 0) errors.push(`code audit has ${codeSummary.unownedFiles} unowned files`);
for (const row of codeRows) {
  const target = path.join(root, row.path);
  if (!fs.existsSync(target)) {
    errors.push(`code audit path disappeared: ${row.path}`);
    continue;
  }
  const currentHash = createHash('sha256').update(fs.readFileSync(target)).digest('hex');
  if (currentHash !== row.sha256) errors.push(`stale code audit hash: ${row.path}`);
  if (!row.owner || !fs.existsSync(path.join(root, row.owner))) errors.push(`missing code owner for ${row.path}: ${row.owner || '(none)'}`);
}
for (const [sourcePath, expectedOwner] of Object.entries({
  'app/api/session/[slug]/[sessionId]/context/route.ts': 'docv2/features/sessions/context-compression.md',
  'app/api/session/[slug]/[sessionId]/approval/route.ts': 'docv2/features/sessions/approvals.md',
  'app/api/session/[slug]/[sessionId]/side-chat/route.ts': 'docv2/features/sessions/side-chat.md',
  'app/api/session/notifications/route.ts': 'docv2/features/sessions/notifications.md',
  'app/api/voice/realtime/start/route.ts': 'docv2/features/chat/realtime-voice.md',
})) {
  const row = codeRows.find((candidate) => candidate.path === sourcePath);
  if (row?.owner !== expectedOwner) errors.push(`specific code owner drift: ${sourcePath} -> ${row?.owner || '(none)'}, expected ${expectedOwner}`);
}

const ownerManifest = JSON.parse(fs.readFileSync(path.join(docsRoot, 'source', 'owners.json'), 'utf8'));
if (codeSummary.fallbackOwnedFiles > ownerManifest.auditBaselines.maxFallbackOwnedFiles) {
  errors.push(`generic code-owner fallbacks increased: ${codeSummary.fallbackOwnedFiles} > ${ownerManifest.auditBaselines.maxFallbackOwnedFiles}`);
}
if (codeSummary.localImports.unresolved > ownerManifest.auditBaselines.maxUnresolvedLocalImports) {
  errors.push(`unresolved local imports increased: ${codeSummary.localImports.unresolved} > ${ownerManifest.auditBaselines.maxUnresolvedLocalImports}`);
}
const routeFiles = walk(path.join(root, 'app', 'api')).filter((file) => file.endsWith(`${path.sep}route.ts`));
for (const routeFile of routeFiles) {
  const relative = path.relative(path.join(root, 'app', 'api'), routeFile);
  const segment = relative.split(path.sep)[0];
  const owner = ownerManifest.routeSegments[segment];
  if (!owner) errors.push(`API route segment has no owner: ${segment}`);
  else if (!fs.existsSync(path.join(root, owner))) errors.push(`API route owner doc missing: ${owner}`);
}

const verificationReport = JSON.parse(fs.readFileSync(path.join(docsRoot, 'verification', 'generated', 'latest-results.json'), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(verificationReport.sourceCommit)) errors.push('verification report has no exact source commit');
const packageVerifiers = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {}).filter((name) => name.startsWith('verify:')).sort();
const reportedVerifiers = verificationReport.results.map((row) => row.name).sort();
if (JSON.stringify(packageVerifiers) !== JSON.stringify(reportedVerifiers)) {
  errors.push('verification report does not cover the exact package verify:* inventory');
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log(`Docs v2 verified: ${markdown.length} Markdown files, ${featureFiles.length} indexed feature cards, ${routeFiles.length} owned API routes, links valid, hand-written files <= 250 lines.`);
