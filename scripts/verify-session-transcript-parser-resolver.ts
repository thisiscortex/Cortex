import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveSessionTranscriptParserArtifact } from '../lib/session-transcripts/parser-artifact';

const root = process.cwd();
const scriptsDir = path.join(root, 'scripts');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-parser-resolver-'));

try {
  const current = resolveSessionTranscriptParserArtifact(scriptsDir);
  assert.equal(current.sourceVerified, true);

  const isolatedScripts = path.join(temp, 'scripts');
  const generated = path.join(isolatedScripts, 'session-transcripts', 'generated');
  fs.mkdirSync(generated, { recursive: true });
  fs.copyFileSync(current.artifactPath, path.join(generated, 'codex-parser.mjs'));
  fs.copyFileSync(path.join(path.dirname(current.artifactPath), 'page-contract.mjs'), path.join(generated, 'page-contract.mjs'));
  fs.copyFileSync(current.manifestPath, path.join(generated, 'codex-parser.manifest.json'));
  assert.equal(resolveSessionTranscriptParserArtifact(isolatedScripts).sourceVerified, false);

  const manifest = path.join(generated, 'codex-parser.manifest.json');
  const portableManifest = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.equal(portableManifest.source.path, 'lib/session-transcripts/codex-parser.ts');
  assert.equal(portableManifest.artifact.path, 'scripts/session-transcripts/generated/codex-parser.mjs');
  assert.equal(portableManifest.pageContract.source.path, 'lib/session-transcripts/page-contract.ts');
  assert.equal(portableManifest.pageContract.artifact.path, 'scripts/session-transcripts/generated/page-contract.mjs');
  // Exercise every manifest path and keep exact allowlisting: do not normalize
  // traversal, absolute paths, or alternate separators into accepted entries.
  for (const field of ['source', 'artifact', 'pageSource', 'pageArtifact']) {
    for (const variant of ['windows', 'traversal', 'absolute']) {
      const altered = structuredClone(portableManifest);
      const entry = field === 'source' ? altered.source
        : field === 'artifact' ? altered.artifact
          : field === 'pageSource' ? altered.pageContract.source : altered.pageContract.artifact;
      entry.path = variant === 'windows' ? path.win32.normalize(entry.path)
        : variant === 'traversal' ? `../${entry.path}` : `/${entry.path}`;
      fs.writeFileSync(manifest, JSON.stringify(altered));
      assert.throws(() => resolveSessionTranscriptParserArtifact(isolatedScripts), /manifest is invalid/);
    }
  }
  fs.copyFileSync(current.manifestPath, manifest);

  fs.writeFileSync(path.join(generated, 'codex-parser.mjs'), 'tampered');
  assert.throws(() => resolveSessionTranscriptParserArtifact(isolatedScripts), /does not match/);
  fs.copyFileSync(current.artifactPath, path.join(generated, 'codex-parser.mjs'));

  fs.rmSync(manifest);
  try {
    fs.symlinkSync(current.manifestPath, manifest);
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    // Directory junctions are real reparse points and need no elevation.
    fs.symlinkSync(path.dirname(current.manifestPath), manifest, 'junction');
  }
  assert.throws(() => resolveSessionTranscriptParserArtifact(isolatedScripts), /non-symlink/);
  console.log('Session transcript parser artifact resolver verification passed.');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
