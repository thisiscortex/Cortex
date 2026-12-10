import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { SESSION_METADATA_DIR } from '@/lib/paths';
import { ensurePrivateStateDirectory, securePrivateState } from '@/lib/private-state';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import { locateDirectory } from './location';
import { ensureProjectMarker } from './marker';
import { normalizeSessionCwd, sessionCwdKey } from './path';

// The single list both the type and the on-disk validation derive from, so a new
// origin can never be writable yet unreadable.
const SESSION_METADATA_ORIGIN_KINDS = ['create', 'resume', 'fork', 'continue', 'delegation', 'council'] as const;

export interface SessionMetadataOrigin {
  readonly kind: typeof SESSION_METADATA_ORIGIN_KINDS[number];
  readonly forkId?: string;
}

export interface CortexSessionMetadata {
  readonly version: 1;
  readonly provider: EngineKind;
  readonly providerHome: string;
  readonly sessionId: string;
  readonly slug: string;
  readonly cwd: string;
  /** Time this metadata was first captured; an old provider session may be older. */
  readonly createdAt: string;
  readonly origin: SessionMetadataOrigin;
}

export interface MetadataIdentity {
  readonly provider: EngineKind;
  readonly sessionId: string;
  readonly providerHome?: string;
  readonly root?: string;
}

function metadataIdentity(input: MetadataIdentity) {
  if (!ENGINE_KINDS.includes(input.provider) || !input.sessionId || input.sessionId.length > 512 || /[\0\r\n]/.test(input.sessionId)) {
    throw new Error('Invalid session metadata identity.');
  }
  const providerHome = sessionCwdKey(path.resolve(input.providerHome || sessionCatalogProviderHome(input.provider)));
  const key = createHash('sha256').update(`${input.provider}\0${providerHome}\0${input.sessionId}`).digest('hex');
  return { providerHome, file: path.join(input.root || SESSION_METADATA_DIR, `${key}.json`) };
}

export function readCortexSessionMetadata(input: MetadataIdentity): CortexSessionMetadata | null {
  const { file, providerHome } = metadataIdentity(input);
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as CortexSessionMetadata;
    if (value.version !== 1 || value.provider !== input.provider || value.sessionId !== input.sessionId
      || value.providerHome !== providerHome || typeof value.slug !== 'string'
      || !normalizeSessionCwd(value.cwd) || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
      || !(SESSION_METADATA_ORIGIN_KINDS as readonly string[]).includes(value.origin?.kind)) return null;
    return { ...value, cwd: normalizeSessionCwd(value.cwd)! };
  } catch { return null; }
}

/** Publish once, atomically. A concurrent writer or existing record always wins. */
export function ensureCortexSessionMetadata(input: MetadataIdentity & {
  readonly slug: string;
  readonly cwd: string;
  readonly origin: SessionMetadataOrigin;
}): CortexSessionMetadata | null {
  const cwd = normalizeSessionCwd(input.cwd);
  if (!cwd || !input.slug || input.slug.length > 8 * 1024) throw new Error('Invalid session metadata directory.');
  const { file, providerHome } = metadataIdentity(input);
  if (fs.existsSync(file)) return readCortexSessionMetadata(input);
  const record: CortexSessionMetadata = {
    version: 1, provider: input.provider, providerHome, sessionId: input.sessionId,
    slug: input.slug, cwd, createdAt: new Date().toISOString(), origin: input.origin,
  };
  ensurePrivateStateDirectory(path.dirname(file));
  const staging = path.join(path.dirname(file), `.metadata-${randomUUID()}`);
  try {
    fs.writeFileSync(staging, `${JSON.stringify(record)}\n`, { flag: 'wx', mode: 0o600 });
    securePrivateState(staging, 'file');
    const fd = fs.openSync(staging, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(staging, file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (process.platform !== 'win32') {
      const directory = fs.openSync(path.dirname(file), 'r');
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    }
    return readCortexSessionMetadata(input);
  } finally { fs.rmSync(staging, { force: true }); }
}

/** A storage failure must not turn a completed provider request into a resend. */
export function captureCortexSessionMetadata(input: Parameters<typeof ensureCortexSessionMetadata>[0]): void {
  try {
    ensureCortexSessionMetadata(input);
    // A marker travels with a copy; identity follows a rename or move. Record both while the folder exists.
    ensureProjectMarker(input.cwd);
    locateDirectory(input.cwd, { root: input.root });
  } catch { console.warn(`[session-metadata] Could not capture ${input.provider} session metadata.`); }
}
