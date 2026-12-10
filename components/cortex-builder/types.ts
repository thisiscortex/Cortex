// Wire shapes returned by /api/builder. These mirror lib/builder/status.ts and
// deliberately contain no credential field.

export interface BuilderUser {
  login: string;
  name: string;
  avatarUrl?: string | null;
}

/** The hidden `gh auth login` / scope refresh / `brew install gh` run by Builder. */
export interface BuilderGhSession {
  id: string;
  kind: 'login' | 'refresh' | 'install';
  state: 'running' | 'done' | 'error';
  userCode: string | null;
  verificationUri: string | null;
  error: string | null;
  outputTail: string;
}

export interface BuilderGhEnvironment {
  installed: boolean;
  version: string | null;
  brewInstalled: boolean;
  loggedIn: boolean;
}

export interface BuilderAuth {
  connected: boolean;
  kind: 'gh-cli' | 'pat' | null;
  user: BuilderUser | null;
  distributionRepository: string | null;
  distributionError: string | null;
  distributionPrivate: boolean;
  missingScopes: string[];
  ghSession: BuilderGhSession | null;
}

/** Builder's description of a pending, destructive reset of the Develop source. */
export interface BuilderSourceCleanConfirmation {
  id: string;
  status: string;
  summary: string;
  workspace: string;
  repository: string;
  branch: string;
  currentCommit: string;
  dirtyFiles: number;
}

export interface BuilderRepository {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  owner: string | null;
  fork: boolean;
  permissions: { pull: boolean; push: boolean; admin: boolean } | null;
}

export interface BuilderCandidate {
  repo: string;
  publishRepo: string;
  defaultBranch: string;
  latestTag: string | null;
  tag: string;
  commit: string;
  kind: string;
}

export interface BuilderJob {
  id: string;
  targetId: string;
  state: 'running' | 'completed' | 'error' | 'stopped';
  phase: string;
  repo: string;
  publishRepo: string | null;
  tag: string;
  commit: string;
  startedAt: number;
  completedAt: number | null;
  error: string | null;
  tail: string;
  result: Record<string, unknown> | null;
  commands: { pinned: string; latest?: string; note: string } | null;
  buildDmg: boolean;
  buildWindows: boolean;
  /** A Windows PC also built macOS on GitHub Actions. */
  buildMacos?: boolean;
  /** Absent on jobs recorded before Builder kept it. */
  signed?: boolean;
  macArch?: BuilderMacArch;
  windows: BuilderWindowsBuild | null;
  /** A Windows PC's macOS half on GitHub Actions (lib/builder/macos-cloud.ts). */
  macos?: BuilderCloudBuild | null;
}

/** Which macOS architectures a release builds. */
export type BuilderMacArch = 'both' | 'arm64' | 'x64';

/** What /api/builder/upstream reports about the official source. */
export interface BuilderUpstream {
  upstream: { repository: string; branch: string; commit: string };
  status: 'behind' | 'current' | 'unknown';
  behind?: number;
  commits?: string[];
  likelyConflicts?: { count: number; files: string[] };
  uncommittedFiles?: number;
  pendingMerge: { upstream: string; conflicts: string[]; startedAt: number } | null;
  note?: string;
}

/** POST /api/builder/upstream merge/finish result. */
export interface BuilderUpstreamMerge {
  merged: boolean;
  commit?: string;
  message?: string;
  conflicts?: { count: number; files: string[] };
}

/** The GitHub Actions half of a release (lib/builder/cloud-build.ts): Windows
 *  from a Mac, or macOS from a Windows PC. */
export type BuilderCloudBuild = BuilderWindowsBuild;

/** The GitHub Actions Windows half of a published release (lib/builder/windows-cloud.ts). */
export interface BuilderWindowsBuild {
  state: 'unavailable' | 'dispatching' | 'queued' | 'running' | 'publishing' | 'completed' | 'failed' | 'quota' | 'canceled';
  detail: string | null;
  sourceRepo: string;
  publishRepo: string;
  tag: string;
  commit: string;
  dispatchedAt: number | null;
  runId: number | null;
  runUrl: string | null;
  assets: { name: string; url: string; size: number }[];
  command: string | null;
  /** A Windows PC building on GitHub Actions: this build creates the release. */
  createsRelease?: boolean;
  /** The run succeeded; a retry only copies its assets into the release. */
  built?: boolean;
  updatedAt: number;
}

/** GET /api/builder/actions-usage: Actions minutes of the source repository's owner. */
export interface BuilderActionsUsage {
  state: 'ok' | 'free' | 'no-access' | 'error';
  owner: string;
  ownerType: 'User' | 'Organization';
  period: string;
  usedMinutes: number | null;
  includedMinutes: number | null;
  remainingMinutes: number | null;
  paidMinutes: number | null;
  windowsBuildMinutes: number;
  windowsBuildMeasured: boolean;
  detail: string;
  grantHint: string | null;
  fetchedAt: number;
}

/** /api/builder/submission: a release sent to thisiscortex for App Store review. */
export interface BuilderAppSubmission {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'published' | 'canceled';
  reviewNotes?: string;
  checkedAt?: number;
  submittedAt: number;
  targetId: string;
  releaseRepo: string;
  tag: string;
  appName: string;
  description: string;
  priceUsd: number | null;
  macDownloadUrl: string | null;
  windowsDownloadUrl: string | null;
  contactEmail: string;
  /** A mini app's App Store listing and the verified release (miniapps/store). */
  store?: { version: string; tagline: string; shortDescription: string; category: string };
}

/** What POST /api/builder/source-sync reports about Builder's release workflows. */
export interface BuilderSyncWorkflows {
  included: string[];
  removed?: string[];
  pushed: boolean;
  code?: string;
  reason?: string;
  github?: {
    actionsEnabled: boolean | null;
    workflows: { file: string; registered: boolean; state: string | null }[];
    ready: boolean;
    problems: string[];
  };
}

export interface BuilderConfirmation {
  id: string;
  targetId: string;
  type: 'publish' | 'retry';
  status: 'pending' | 'confirming' | 'started' | 'denied' | 'expired' | 'invalidated' | 'error';
  summary: string;
  repo: string;
  publishRepo: string | null;
  tag: string;
  commit: string;
  signed: boolean;
  buildDmg: boolean;
  buildWindows: boolean;
  createdAt: number;
  expiresAt: number;
  error: string | null;
}

export interface BuilderWorkspace {
  path: string;
  ready: boolean;
  branch: string | null;
  commit: string | null;
  subject: string | null;
  dirtyFiles: number;
  error: string | null;
}

export type BuilderDevelopRunStage = 'stopping' | 'installing' | 'port' | 'launching' | 'ready' | 'stopped' | 'error';

/** Mirrors ElectronDevelopRunProgress in lib/builder/develop-run.ts. */
export interface BuilderDevelopRunProgress {
  state: 'starting' | 'running' | 'stopping' | 'stopped' | 'error';
  stage: BuilderDevelopRunStage;
  trigger: 'start' | 'restart';
  stopReason: 'restart' | 'stop' | null;
  installedDependencies: boolean;
  phase: string;
  command: string;
  port: number | null;
  url: string | null;
  startedAt: number;
  readyAt: number | null;
  completedAt: number | null;
  error: string | null;
  errorExcerpt: string | null;
}

export interface BuilderStatus {
  revision: number;
  platformSupported: boolean;
  hostPlatform: string;
  github: BuilderGhEnvironment;
  distributionRepoName: string;
  sourceRepoName: string;
  sourceMode: 'fork' | 'private' | null;
  officialRepo: string;
  setupLinks: { createSourceRepo: string | null; createReleaseRepo: string | null };
  signingDirectory: { configured: boolean; name: string | null };
  auth: BuilderAuth;
  selectedRepository: BuilderRepository | null;
  sourceSync: { repository: string; commit: string } | null;
  /** GitHub's default-branch head while sourceSync is empty; commit null means
   *  the branch does not exist yet. null when not checked or unreachable. */
  remoteBranch: { repository: string; commit: string | null } | null;
  releaseCandidate: BuilderCandidate | null;
  confirmation: BuilderConfirmation | null;
  overlayOpenRequest: {
    id: number;
    expiresAt: number;
    externalUrl: string | null;
    openOverlay: boolean;
  } | null;
  job: BuilderJob | null;
  /** Set when the last failed job can no longer be retried as it was: the
   *  source repository has a newer commit, so a new release is the way on. */
  retryBlock?: { reason: 'source-moved'; commit: string } | null;
  /** The Builder-owned development app (lib/builder/develop-run.ts), tail-free. */
  developRun?: BuilderDevelopRunProgress | null;
  workspace: BuilderWorkspace;
  lastPublished: { repo: string; tag: string; at: number } | null;
  useOwnBuild: boolean;
  targets: {
    id: string;
    displayName: string;
    productId: string;
    hasDev: boolean;
    capabilities: ('dmg' | 'signing')[];
    /** Can release Apple Silicon or Intel on its own. */
    singleMacArch?: boolean;
    selectedRepository: BuilderRepository | null;
    lastPublished: { repo: string; tag: string; at: number } | null;
    useOwnBuild: boolean;
  }[];
  activeTargetId: string;
}

export interface BuilderPreflight {
  ok: boolean;
  checks: { name: string; ok: boolean; detail: string; advisory?: boolean }[];
  candidate: BuilderCandidate;
}

/** Developer ID signing readiness as /api/builder/signing reports it. */
export interface BuilderSigning {
  supported: boolean;
  folder: { configured: boolean; name: string | null };
  files: { notaryEnv: boolean; authKey: boolean; keyId: string | null };
  identities: string[];
  notarytool: boolean;
  ready: boolean;
  missing: string[];
}
