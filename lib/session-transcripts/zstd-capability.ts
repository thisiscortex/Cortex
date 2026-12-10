import * as zlib from 'node:zlib';

export interface SessionTranscriptZstdCapability {
  readonly available: boolean;
  readonly reason: string | null;
}

/**
 * Page workers may use only Node's native streaming zstd API. A shell fallback
 * would inherit PATH and bypass the packaged-runtime boundary.
 */
export function sessionTranscriptZstdCapability(): SessionTranscriptZstdCapability {
  const runtime = zlib as typeof zlib & { createZstdDecompress?: unknown };
  if (typeof runtime.createZstdDecompress === 'function') return { available: true, reason: null };
  return {
    available: false,
    reason: `Node ${process.versions.node} does not provide createZstdDecompress.`,
  };
}
