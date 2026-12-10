import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface SessionTranscriptParserArtifact {
  readonly artifactPath: string;
  readonly manifestPath: string;
  readonly sourceVerified: boolean;
}

interface ParserManifest {
  readonly schemaVersion: number;
  readonly source: { readonly path: string; readonly sha256: string };
  readonly artifact: { readonly path: string; readonly sha256: string };
  readonly pageContract: {
    readonly source: { readonly path: string; readonly sha256: string };
    readonly artifact: { readonly path: string; readonly sha256: string };
  };
}

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function regularFile(file: string, label: string): void {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} must be a regular non-symlink file.`);
}

export function resolveSessionTranscriptParserArtifact(scriptsDir: string): SessionTranscriptParserArtifact {
  const generated = path.join(scriptsDir, 'session-transcripts', 'generated');
  const manifestPath = path.join(generated, 'codex-parser.manifest.json');
  const artifactPath = path.join(generated, 'codex-parser.mjs');
  regularFile(manifestPath, 'Parser manifest');
  regularFile(artifactPath, 'Parser artifact');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ParserManifest;
  const pageArtifactPath = path.join(generated, 'page-contract.mjs');
  regularFile(pageArtifactPath, 'Page contract artifact');
  // Manifest paths are portable POSIX identifiers written by the builder.
  // Use native path.join only when locating files on the current filesystem.
  if (manifest.schemaVersion !== 2 || manifest.artifact?.path !== path.posix.join('scripts', 'session-transcripts', 'generated', 'codex-parser.mjs')
    || !/^[a-f0-9]{64}$/.test(manifest.artifact?.sha256 || '')
    || manifest.source?.path !== path.posix.join('lib', 'session-transcripts', 'codex-parser.ts')
    || !/^[a-f0-9]{64}$/.test(manifest.source?.sha256 || '')
    || manifest.pageContract?.artifact?.path !== path.posix.join('scripts', 'session-transcripts', 'generated', 'page-contract.mjs')
    || !/^[a-f0-9]{64}$/.test(manifest.pageContract?.artifact?.sha256 || '')
    || manifest.pageContract?.source?.path !== path.posix.join('lib', 'session-transcripts', 'page-contract.ts')
    || !/^[a-f0-9]{64}$/.test(manifest.pageContract?.source?.sha256 || '')) {
    throw new Error('Parser artifact manifest is invalid.');
  }
  if (sha256(artifactPath) !== manifest.artifact.sha256) throw new Error('Parser artifact does not match its manifest.');
  if (sha256(pageArtifactPath) !== manifest.pageContract.artifact.sha256) throw new Error('Page contract artifact does not match its manifest.');
  const root = path.resolve(scriptsDir, '..');
  const sourcePath = path.join(root, manifest.source.path);
  const sourceVerified = fs.existsSync(sourcePath);
  if (sourceVerified) {
    regularFile(sourcePath, 'Parser source');
    if (sha256(sourcePath) !== manifest.source.sha256) throw new Error('Parser source changed after artifact build.');
    const pageSourcePath = path.join(root, manifest.pageContract.source.path);
    regularFile(pageSourcePath, 'Page contract source');
    if (sha256(pageSourcePath) !== manifest.pageContract.source.sha256) throw new Error('Page contract source changed after artifact build.');
  }
  return { artifactPath, manifestPath, sourceVerified };
}
