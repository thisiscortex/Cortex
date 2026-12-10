import type { Engine, EngineKind } from '@/lib/engines/types';
import type { Project } from '@/lib/types';
import { findSessionForkByTarget, readDurableSessionForkTarget } from '@/lib/session-fork/target-store';
import { locateDirectory } from './location';
import { nativeSessionCwd, providerTranscriptPaths } from './native';
import { normalizeSessionCwd, sessionCwdKey } from './path';
import { readCortexSessionMetadata, type MetadataIdentity } from './store';
import { transcriptSessionCwd } from './transcript';

interface ResolutionOptions {
  readonly project?: Project;
  readonly root?: string;
  readonly providerHome?: string;
  readonly locateTranscript?: Engine['getSessionFilePath'];
}

export interface SessionDirectoryLocation {
  /** Existing directory chosen by priority, following a rename/move when one is known. */
  readonly cwd: string | null;
  /** Set when `cwd` is a moved copy of this recorded path. */
  readonly relocatedFrom?: string;
  /** Highest-priority recorded directory that no longer exists and could not be followed. */
  readonly missing: string | null;
  /** Several copies of the missing directory carry its marker. */
  readonly candidates?: readonly string[];
}

export type ProjectDirectoryResolution =
  | { readonly kind: 'resolved'; readonly cwd: string; readonly relocatedFrom?: string }
  | { readonly kind: 'conflict'; readonly candidates: readonly string[] }
  | { readonly kind: 'missing'; readonly missing: readonly string[] }
  | { readonly kind: 'unresolved' };

function appCwd(provider: EngineKind, slug: string, sessionId: string, options: ResolutionOptions): string | null {
  const identity: MetadataIdentity = { provider, sessionId, root: options.root, providerHome: options.providerHome };
  const saved = readCortexSessionMetadata(identity);
  if (saved) return saved.cwd;
  // Retain first priority for fork receipts created before the general metadata store.
  if (options.root) return null;
  try {
    const forkId = findSessionForkByTarget({ provider, sessionId });
    const target = forkId ? readDurableSessionForkTarget({ forkId }) : null;
    return target?.slug === slug ? normalizeSessionCwd(target.cwd) : null;
  } catch { return null; }
}

function locator(provider: EngineKind, slug: string, sessionId: string, options: ResolutionOptions): string | null {
  try {
    return options.locateTranscript?.(slug, sessionId) || providerTranscriptPaths(provider, slug, sessionId)[0] || null;
  } catch { return null; }
}

/** Priority order, evaluated lazily so a transcript is scanned only when earlier tiers fail. */
function* candidates(provider: EngineKind, slug: string, sessionId: string, options: ResolutionOptions) {
  yield appCwd(provider, slug, sessionId, options);
  const file = locator(provider, slug, sessionId, options);
  yield nativeSessionCwd(provider, slug, sessionId, file);
  for (const candidate of providerTranscriptPaths(provider, slug, sessionId, file)) {
    yield transcriptSessionCwd(candidate);
  }
}

/**
 * Same ordered authority for exact-session resume, fork, Open with and metadata
 * readback. A recorded path that no longer exists is followed by identity; if it
 * cannot be followed, the next tier gets its turn instead of returning a dead path.
 */
export function locateMetadataSessionCwd(provider: EngineKind, slug: string, sessionId: string, options: ResolutionOptions = {}): SessionDirectoryLocation {
  let missing: string | null = null;
  const tried = new Set<string>();
  for (const candidate of candidates(provider, slug, sessionId, options)) {
    if (!candidate || tried.has(sessionCwdKey(candidate))) continue;
    tried.add(sessionCwdKey(candidate));
    const located = locateDirectory(candidate, { root: options.root });
    if (located.cwd) return { cwd: located.cwd, relocatedFrom: located.relocatedFrom, missing: null };
    if (located.candidates?.length) return { cwd: null, missing: candidate, candidates: located.candidates };
    missing ??= candidate;
  }
  return { cwd: null, missing };
}

/** String form for callers that display or forward a directory; a dead path is still reported. */
export function resolveMetadataSessionCwd(provider: EngineKind, slug: string, sessionId: string, options: ResolutionOptions = {}): string | null {
  const located = locateMetadataSessionCwd(provider, slug, sessionId, options);
  return located.cwd || located.missing;
}

/** Resolve each member by priority, then reject a group spanning existing directories. */
export function resolveMetadataProjectDirectory(engine: Engine, slug: string, options: ResolutionOptions = {}): ProjectDirectoryResolution {
  const project = options.project || engine.listProjects().find((entry) => entry.slug === slug);
  if (!project) return { kind: 'unresolved' };
  const existing = new Map<string, SessionDirectoryLocation>();
  const missing = new Map<string, string>();
  const copies = new Map<string, string>();
  for (const session of project.sessions) {
    const located = locateMetadataSessionCwd(engine.kind, slug, session.sessionId, {
      ...options, locateTranscript: engine.getSessionFilePath,
    });
    if (located.cwd) existing.set(sessionCwdKey(located.cwd), located);
    else if (located.candidates?.length) for (const copy of located.candidates) copies.set(sessionCwdKey(copy), copy);
    else if (located.missing) missing.set(sessionCwdKey(located.missing), located.missing);
  }
  if (existing.size === 1) {
    const [located] = existing.values();
    return { kind: 'resolved', cwd: located.cwd!, ...(located.relocatedFrom ? { relocatedFrom: located.relocatedFrom } : {}) };
  }
  if (existing.size > 1) return { kind: 'conflict', candidates: [...existing.values()].map((located) => located.cwd!) };
  if (copies.size) return { kind: 'conflict', candidates: [...copies.values()] };
  if (missing.size) return { kind: 'missing', missing: [...missing.values()] };
  return { kind: 'unresolved' };
}

export function resolveMetadataProjectCwd(engine: Engine, slug: string, options: ResolutionOptions = {}): string | null {
  const resolution = resolveMetadataProjectDirectory(engine, slug, options);
  return resolution.kind === 'resolved' ? resolution.cwd : null;
}
