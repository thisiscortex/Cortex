import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SCRIPTS_DIR } from '@/lib/paths';
import { resolveSessionTranscriptParserArtifact } from './parser-artifact';

interface Revision { signature: string; sha256: string }
const root = globalThis as typeof globalThis & { __cortexPageParserRevision?: Revision };

/** Stat-guard the validated artifact; changed source/manifest/artifacts are revalidated. */
export function sessionPageParserRevision(): string {
  const project = path.dirname(SCRIPTS_DIR);
  const files = [
    path.join(SCRIPTS_DIR, 'session-transcripts/generated/codex-parser.manifest.json'),
    path.join(SCRIPTS_DIR, 'session-transcripts/generated/codex-parser.mjs'),
    path.join(SCRIPTS_DIR, 'session-transcripts/generated/page-contract.mjs'),
    path.join(project, 'lib/session-transcripts/codex-parser.ts'),
    path.join(project, 'lib/session-transcripts/page-contract.ts'),
  ];
  const signature = JSON.stringify(files.map(file => {
    try {
      const stat = fs.lstatSync(file, { bigint: true });
      return [file, stat.dev.toString(), stat.ino.toString(), stat.size.toString(), stat.mtimeNs.toString(), stat.ctimeNs.toString(), stat.isSymbolicLink()];
    } catch { return [file, null]; }
  }));
  if (root.__cortexPageParserRevision?.signature === signature) return root.__cortexPageParserRevision.sha256;
  const artifact = resolveSessionTranscriptParserArtifact(SCRIPTS_DIR);
  const sha256 = createHash('sha256').update(fs.readFileSync(artifact.artifactPath)).digest('hex');
  root.__cortexPageParserRevision = { signature, sha256 };
  return sha256;
}
