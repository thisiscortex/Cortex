import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const source = path.join(root, 'lib', 'session-transcripts', 'codex-parser.ts');
const pageContractSource = path.join(root, 'lib', 'session-transcripts', 'page-contract.ts');
const generatedDir = path.join(root, 'scripts', 'session-transcripts', 'generated');
const artifact = path.join(generatedDir, 'codex-parser.mjs');
const pageContractArtifact = path.join(generatedDir, 'page-contract.mjs');
const manifest = path.join(generatedDir, 'codex-parser.manifest.json');

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (!fs.statSync(source).isFile()) throw new Error(`Parser source is missing: ${source}`);
if (!fs.statSync(pageContractSource).isFile()) throw new Error(`Page contract source is missing: ${pageContractSource}`);
fs.mkdirSync(generatedDir, { recursive: true });

const bun = process.versions.bun ? process.execPath : (process.env.CORTEX_BUN_EXECUTABLE || 'bun');
for (const [entry, output, label] of [[source, artifact, 'Parser'], [pageContractSource, pageContractArtifact, 'Page contract']]) {
  const build = spawnSync(bun, [
    'build', entry, '--target=node', '--format=esm', '--outfile', output,
  ], { cwd: root, encoding: 'utf8' });
  if (build.error || build.status !== 0) {
    throw new Error(`${label} artifact build failed.\n${build.stdout || ''}${build.stderr || ''}`);
  }
}

const body = {
  schemaVersion: 2,
  source: { path: 'lib/session-transcripts/codex-parser.ts', sha256: sha256(source) },
  artifact: { path: 'scripts/session-transcripts/generated/codex-parser.mjs', sha256: sha256(artifact) },
  pageContract: {
    source: { path: 'lib/session-transcripts/page-contract.ts', sha256: sha256(pageContractSource) },
    artifact: { path: 'scripts/session-transcripts/generated/page-contract.mjs', sha256: sha256(pageContractArtifact) },
  },
  builder: { executable: bun, version: process.version, bun: process.versions.bun || null },
};
const temporary = `${manifest}.tmp-${process.pid}`;
fs.writeFileSync(temporary, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
fs.renameSync(temporary, manifest);
console.log(`Built parser artifact ${body.artifact.sha256} and page contract ${body.pageContract.artifact.sha256}.`);
