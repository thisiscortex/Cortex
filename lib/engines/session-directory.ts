import {
  codexCachedSessionSummary,
  codexSessionPageLifecycle,
  codexSessionDirectory,
  codexSessionPageSource,
  type CodexCachedSessionSummary,
  type CodexSessionPageLifecycle,
  type CodexSessionPageLifecycleInput,
  type CodexSessionPageSource,
} from './codex';
import { cwdForAntigravitySession } from '../antigravity-store';
import { localCachedSessionSummary, localSessionDirectory, localSessionPageLifecycle, localSessionPageSource } from './local';
import { metaCachedSessionSummary, metaSessionDirectory, metaSessionPageLifecycle, metaSessionPageSource } from './meta';
import type { EngineKind } from './types';
import { resolveMetadataSessionCwd } from '@/lib/session-metadata/resolve';

export interface SessionDirectoryResolution {
  supported: boolean;
  cwd: string | null;
}

const UNSUPPORTED: SessionDirectoryResolution = { supported: false, cwd: null };

export interface SessionPageSourceResolution {
  supported: boolean;
  source: CodexSessionPageSource | null;
}

const UNSUPPORTED_PAGE_SOURCE: SessionPageSourceResolution = { supported: false, source: null };

export interface CachedSessionSummaryResolution {
  supported: boolean;
  summary: CodexCachedSessionSummary | null;
}

const UNSUPPORTED_SUMMARY: CachedSessionSummaryResolution = { supported: false, summary: null };

export function resolveSessionDirectory(
  provider: EngineKind,
  slug: string,
  sessionId: string,
): SessionDirectoryResolution {
  const recorded = resolveMetadataSessionCwd(provider, slug, sessionId);
  if (recorded) return { supported: true, cwd: recorded };
  switch (provider) {
    case 'codex':
      return { supported: true, cwd: codexSessionDirectory(slug, sessionId) };
    case 'local':
      return { supported: true, cwd: localSessionDirectory(slug, sessionId) };
    case 'meta':
      return { supported: true, cwd: metaSessionDirectory(slug, sessionId) };
    case 'antigravity':
      return { supported: true, cwd: cwdForAntigravitySession(sessionId) };
    default:
      return UNSUPPORTED;
  }
}

export function resolveCachedSessionSummary(
  provider: EngineKind,
  slug: string,
  sessionId: string,
): CachedSessionSummaryResolution {
  switch (provider) {
    case 'codex':
      return { supported: true, summary: codexCachedSessionSummary(slug, sessionId) };
    case 'local':
      return { supported: true, summary: localCachedSessionSummary(slug, sessionId) };
    case 'meta':
      return { supported: true, summary: metaCachedSessionSummary(slug, sessionId) };
    default:
      return UNSUPPORTED_SUMMARY;
  }
}

/** Resolve a Codex-family rollout with bounded metadata only; never full-parse it. */
export function resolveSessionPageSource(
  provider: EngineKind,
  slug: string,
  sessionId: string,
): SessionPageSourceResolution {
  switch (provider) {
    case 'codex':
      return { supported: true, source: codexSessionPageSource(slug, sessionId) };
    case 'local':
      return { supported: true, source: localSessionPageSource(slug, sessionId) };
    case 'meta':
      return { supported: true, source: metaSessionPageSource(slug, sessionId) };
    default:
      return UNSUPPORTED_PAGE_SOURCE;
  }
}

/** Host-only lifecycle reconciliation for the three Codex-format page stores. */
export function resolveSessionPageLifecycle(
  provider: EngineKind,
  input: CodexSessionPageLifecycleInput,
): CodexSessionPageLifecycle | null {
  switch (provider) {
    case 'codex':
      return codexSessionPageLifecycle(input);
    case 'local':
      return localSessionPageLifecycle(input);
    case 'meta':
      return metaSessionPageLifecycle(input);
    default:
      return null;
  }
}
