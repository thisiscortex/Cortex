/**
 * The download and extraction primitives the `artifact` strategy runs on.
 *
 * Downloads require exact bytes/SHA-256 and fixed HTTPS redirects; extraction
 * still
 * enforces entry/size limits and contained symlinks after prefix stripping.
 * CUA Driver has its own verifier and is not changed by this ownership move.
 */
export {
  downloadVerifiedArtifact,
  ArtifactDownloadError,
  type DownloadedArtifact,
  type ArtifactDownloadProgress,
} from './artifact-download';

export {
  extractVerifiedArtifactArchive as extractVerifiedArchive,
  ArtifactArchiveError,
  type ArtifactArchiveInspection,
} from './artifact-archive';
