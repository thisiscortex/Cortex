import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const artifactOnly = process.argv.includes('--artifact-only');
const root = process.cwd();
const generated = path.join(root, 'scripts', 'session-transcripts', 'generated');
const manifestPath = path.join(generated, 'codex-parser.manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.equal(manifest.schemaVersion, 2);
const artifactPath = path.join(root, manifest.artifact.path);
const digest = crypto.createHash('sha256').update(fs.readFileSync(artifactPath)).digest('hex');
assert.equal(digest, manifest.artifact.sha256, 'parser artifact does not match manifest');
const pageContractPath = path.join(root, manifest.pageContract.artifact.path);
const pageContractDigest = crypto.createHash('sha256').update(fs.readFileSync(pageContractPath)).digest('hex');
assert.equal(pageContractDigest, manifest.pageContract.artifact.sha256, 'page contract artifact does not match manifest');

if (!artifactOnly) {
  const sourcePath = path.join(root, manifest.source.path);
  const sourceDigest = crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex');
  assert.equal(sourceDigest, manifest.source.sha256, 'parser source changed after artifact build');
  const pageSourcePath = path.join(root, manifest.pageContract.source.path);
  const pageSourceDigest = crypto.createHash('sha256').update(fs.readFileSync(pageSourcePath)).digest('hex');
  assert.equal(pageSourceDigest, manifest.pageContract.source.sha256, 'page contract source changed after artifact build');
}

const module = await import(pathToFileURL(artifactPath).href);
assert.equal(typeof module.normalizeCodexTranscriptLines, 'function');
const normalized = module.normalizeCodexTranscriptLines([
  JSON.stringify({ type: 'turn_context', payload: { session_id: 'artifact-fixture', cwd: '/artifact' } }),
  JSON.stringify({ type: 'response_item', payload: { role: 'user', content: 'artifact parser fixture' } }),
]);
assert.equal(normalized.sessionId, 'artifact-fixture');
assert.equal(normalized.messages[0]?.text, 'artifact parser fixture');
const pageModule = await import(pathToFileURL(pageContractPath).href);
assert.equal(typeof pageModule.buildSessionTranscriptPage, 'function');
console.log(`Session transcript parser artifact verification passed from ${root}.`);
