// Process-wide Cortex Builder state.
//
// The standalone app kept this in Electron main module scope. Inside Cortex the
// same state has to survive Next's route-module reloads, so it hangs off
// `globalThis` exactly like `global.__postizOp` in lib/postiz-installer.ts. What
// must outlive the process (the GitHub token, the selected repository, the last
// release job) is mirrored to owner-only files under BUILDER_DIR.
//
// Everything about a *release* (selected repo, distribution repo, candidate,
// last sync, last job, publish channel opt-in) is scoped per Builder target —
// Cortex and CallBot each have their own. What's scoped process-wide instead:
// the GitHub account (one connection serves every target), and the single
// active build/confirmation/source-clean (Builder runs one release at a time
// regardless of which target it's for — see lib/builder/confirmations.ts).

import fs from 'fs';
import path from 'path';
import {
  BUILDER_AUTH_FILE,
  BUILDER_CONFIG_FILE,
  BUILDER_DIR,
  BUILDER_JOBS_DIR,
  BUILDER_STATE_FILE,
} from '../paths';
import type { BumpKind } from './core';
import type { MacArch } from './target-types';
import { ensurePrivateDir, readJsonFile, writePrivateJson } from './fsutil';
import type { CloudBuild } from './cloud-build';
import { migrateStandaloneBuilder } from './migrate';

export interface GitHubUser {
  login: string;
  name: string;
  avatarUrl?: string | null;
}

export interface AuthRecord {
  kind: 'gh-cli' | 'pat';
  /** A PAT is stored. For `gh-cli` this is only an in-memory copy of the token
   *  `gh auth token` last returned; it is never written to disk and is empty
   *  until the first resolveAuthToken(). */
  accessToken: string;
  user?: GitHubUser;
  /** OAuth scopes GitHub reported for the token; null when it reports none (fine-grained tokens). */
  scopes?: string[] | null;
}

export interface Repository {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  cloneUrl: string;
  owner?: string;
  /** GitHub marks the repository as a fork (of anything). */
  fork?: boolean;
  permissions?: { pull?: boolean; push?: boolean; admin?: boolean } | null;
}

export interface ReleaseCandidate {
  repo: string;
  publishRepo: string;
  private: boolean;
  defaultBranch: string;
  latestTag: string | null;
  tag: string;
  commit: string;
  kind: BumpKind | 'retry';
}

export interface PreparedRelease extends ReleaseCandidate {
  workspace: string;
  checkedAt?: number;
  remoteCommit?: string | null;
  buildDmg?: boolean;
}

export type JobState = 'running' | 'completed' | 'error' | 'stopped';

export interface JobSnapshot {
  id: string;
  targetId: string;
  state: JobState;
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
  buildWindows?: boolean;
  /** A Windows PC also builds macOS on GitHub Actions (lib/builder/macos-cloud.ts). */
  buildMacos?: boolean;
  /** Developer ID signing was asked for. Absent on jobs recorded before it was kept. */
  signed?: boolean;
  /** macOS architectures built. Absent on older jobs, which always built both. */
  macArch?: MacArch;
  /** The GitHub Actions Windows half of a release (lib/builder/windows-cloud.ts). */
  windows?: CloudBuild | null;
  /** The GitHub Actions macOS half of a Windows PC's release (lib/builder/macos-cloud.ts). */
  macos?: CloudBuild | null;
  /** The GitHub Actions Windows installer of a mini app release (lib/builder/miniapps/windows-cloud.ts). */
  miniappWindows?: CloudBuild | null;
  /** Host that built a Mini App; absent on historical Mac jobs. */
  miniappHostPlatform?: 'darwin' | 'win32';
  buildMiniappWindows?: boolean;
}

export interface Job extends JobSnapshot {
  logPath: string;
  child?: { pid?: number; kill: (signal?: NodeJS.Signals) => boolean } | null;
  stopping?: boolean;
}

export type ConfirmationStatus =
  | 'pending'
  | 'confirming'
  | 'started'
  | 'denied'
  | 'expired'
  | 'invalidated'
  | 'error';

export interface Confirmation {
  id: string;
  targetId: string;
  type: 'publish' | 'retry';
  kind?: BumpKind;
  status: ConfirmationStatus;
  summary: string;
  repo: string;
  publishRepo: string | null;
  tag: string;
  commit: string;
  signed: boolean;
  buildDmg: boolean;
  /** Also build the Windows installer on GitHub Actions (uses the user's minutes). */
  buildWindows: boolean;
  /** A Windows PC also builds macOS on GitHub Actions (uses the user's minutes). */
  buildMacos?: boolean;
  macArch: MacArch;
  createdAt: number;
  expiresAt: number;
  error?: string | null;
}

export type SourceCleanConfirmationStatus =
  | 'pending'
  | 'confirming'
  | 'completed'
  | 'denied'
  | 'expired'
  | 'error';

export interface SourceCleanConfirmation {
  id: string;
  targetId: string;
  status: SourceCleanConfirmationStatus;
  summary: string;
  workspace: string;
  repository: string;
  branch: string;
  currentCommit: string;
  dirtyFiles: number;
  createdAt: number;
  expiresAt: number;
  completedCommit?: string | null;
  error?: string | null;
}

/** A short-lived, in-memory renderer hint created by the Builder MCP. It is
 * deliberately not persisted: an agent asking to show Builder once must not
 * reopen the studio after a reload or a later app launch. */
export interface OverlayOpenRequest {
  id: number;
  expiresAt: number;
  externalUrl: string | null;
  openOverlay: boolean;
}

/** Everything about a release that belongs to one Builder target. */
export interface BuilderTargetRecord {
  selectedRepo: Repository | null;
  distributionRepo: Repository | null;
  distributionError: string | null;
  distributionPromise: Promise<Repository> | null;
  preparedRelease: PreparedRelease | null;
  currentCandidate: ReleaseCandidate | null;
  sourceSync: { repository: string; commit: string } | null;
  lastJob: JobSnapshot | null;
  /** Set after a successful publish. Read by lib/builder/product-channel.ts to
   *  decide whether this target's App Store product can offer this user's own
   *  build — never by anything that installs or updates Cortex itself. */
  lastPublished: { repo: string; tag: string; at: number } | null;
  /** Explicit opt-in, defaulted off: a Builder target existing must never by
   *  itself redirect where an App Store product installs from. */
  useOwnBuild: boolean;
}

function emptyTargetRecord(): BuilderTargetRecord {
  return {
    selectedRepo: null,
    distributionRepo: null,
    distributionError: null,
    distributionPromise: null,
    preparedRelease: null,
    currentCandidate: null,
    sourceSync: null,
    lastJob: null,
    lastPublished: null,
    useOwnBuild: false,
  };
}

export interface BuilderState {
  auth: AuthRecord | null;
  repositoryCache: Repository[];
  activeJob: Job | null;
  confirmation: Confirmation | null;
  confirmationTimer: NodeJS.Timeout | null;
  sourceCleanConfirmation: SourceCleanConfirmation | null;
  sourceCleanConfirmationTimer: NodeJS.Timeout | null;
  overlayOpenRequest: OverlayOpenRequest | null;
  /** Which compiled-in Builder target the workspace/develop-run/status
   *  surfaces operate on when a caller doesn't name one explicitly. Only ever
   *  set to a registry id (app/api/builder/targets/route.ts validates this
   *  before assigning it) — never caller-supplied free text. */
  activeTargetId: string;
  targets: Record<string, BuilderTargetRecord>;
  revision: number;
}

interface PersistedTargetRecord {
  selectedRepo?: Repository | null;
  /** Persisted alongside lastPublished because product-channel.ts requires
   *  both to agree. Keeping this in memory only made a restart silently
   *  invalidate an opted-in publish channel, which reroutes an App Store
   *  install to the official build. */
  distributionRepo?: Repository | null;
  sourceSync?: { repository: string; commit: string } | null;
  lastPublished?: { repo: string; tag: string; at: number } | null;
  useOwnBuild?: boolean;
}

interface PersistedState {
  version?: 2;
  activeTargetId?: string;
  targets?: Record<string, PersistedTargetRecord>;
  // v1 shape (pre-multi-target): flat fields belonging to the only target
  // that existed then — migrated into targets.cortex below.
  selectedRepo?: Repository | null;
  sourceSync?: { repository: string; commit: string } | null;
  lastPublished?: { repo: string; tag: string; at: number } | null;
  useOwnBuild?: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexBuilderState: BuilderState | undefined;
}

export { ensurePrivateDir, readJsonFile, writePrivateJson };

function targetRecordOf(state: BuilderState, targetId: string): BuilderTargetRecord {
  let record = state.targets[targetId];
  if (!record) {
    record = emptyTargetRecord();
    state.targets[targetId] = record;
  }
  return record;
}

/** Lazily creates the record on first access — every target starts empty. */
export function targetRecord(targetId: string): BuilderTargetRecord {
  return targetRecordOf(builderState(), targetId);
}

export function activeTargetRecord(): BuilderTargetRecord {
  const state = builderState();
  return targetRecordOf(state, state.activeTargetId);
}

function loadPersisted(state: BuilderState): void {
  const stored = readJsonFile<(Omit<AuthRecord, 'kind'> & { kind?: string }) | null>(BUILDER_AUTH_FILE, null);
  if (stored?.kind === 'gh-cli' && stored.user?.login) {
    // No token on disk in gh mode: resolveAuthToken() asks `gh auth token`.
    state.auth = { kind: 'gh-cli', accessToken: '', user: stored.user, scopes: stored.scopes ?? null };
  } else if (stored?.kind === 'pat' && stored.accessToken) {
    state.auth = stored as AuthRecord;
  } else if (stored) {
    // A token from the retired Cortex Builder GitHub App: the account must
    // sign in again with the GitHub CLI. Dropping the file keeps it off disk.
    try {
      fs.unlinkSync(BUILDER_AUTH_FILE);
    } catch {
      /* already gone */
    }
    console.info(JSON.stringify({ event: 'builder.auth.legacy_app_cleared', kind: stored.kind || null }));
  }
  const persisted = readJsonFile<PersistedState>(BUILDER_STATE_FILE, {});
  if (persisted.version === 2 && persisted.targets) {
    for (const [id, saved] of Object.entries(persisted.targets)) {
      const record = targetRecordOf(state, id);
      if (saved.selectedRepo?.fullName) record.selectedRepo = saved.selectedRepo;
      if (saved.distributionRepo?.fullName) record.distributionRepo = saved.distributionRepo;
      if (saved.sourceSync?.commit) record.sourceSync = saved.sourceSync;
      if (saved.lastPublished?.repo && saved.lastPublished?.tag) record.lastPublished = saved.lastPublished;
      record.useOwnBuild = saved.useOwnBuild === true;
    }
    if (persisted.activeTargetId) state.activeTargetId = persisted.activeTargetId;
  } else if (persisted.selectedRepo || persisted.sourceSync || persisted.lastPublished || persisted.useOwnBuild) {
    // v1 migration: there was only ever one target, Cortex.
    const record = targetRecordOf(state, 'cortex');
    if (persisted.selectedRepo?.fullName) record.selectedRepo = persisted.selectedRepo;
    if (persisted.sourceSync?.commit) record.sourceSync = persisted.sourceSync;
    if (persisted.lastPublished?.repo && persisted.lastPublished?.tag) record.lastPublished = persisted.lastPublished;
    record.useOwnBuild = persisted.useOwnBuild === true;
  }
  loadLastJobs(state);
}

/** Scans every persisted job, newest first, and keeps the most recent one per
 *  target. Job files written before targetId existed are treated as Cortex's
 *  (it was the only target then). */
function loadLastJobs(state: BuilderState): void {
  let files: string[];
  try {
    files = fs.readdirSync(BUILDER_JOBS_DIR)
      .filter((file) => file.endsWith('.json'))
      .sort((a, b) => fs.statSync(path.join(BUILDER_JOBS_DIR, b)).mtimeMs
        - fs.statSync(path.join(BUILDER_JOBS_DIR, a)).mtimeMs);
  } catch {
    return;
  }
  const seen = new Set<string>();
  for (const file of files) {
    const stored = readJsonFile<(JobSnapshot & { logPath?: string; targetId?: string }) | null>(
      path.join(BUILDER_JOBS_DIR, file),
      null,
    );
    if (!stored?.id) continue;
    const targetId = stored.targetId || 'cortex';
    if (seen.has(targetId)) continue;
    seen.add(targetId);
    // A job left as `running` belonged to a process that is gone; surfacing it
    // as running would block every later build behind a job nothing can finish.
    targetRecordOf(state, targetId).lastJob = stored.state === 'running'
      ? { ...stored, targetId, state: 'error', error: stored.error || 'Cortex quit while this build was running', phase: 'Interrupted' }
      : { ...stored, targetId };
  }
}

export function builderState(): BuilderState {
  if (!globalThis.__cortexBuilderState) {
    const state: BuilderState = {
      auth: null,
      repositoryCache: [],
      activeJob: null,
      confirmation: null,
      confirmationTimer: null,
      sourceCleanConfirmation: null,
      sourceCleanConfirmationTimer: null,
      overlayOpenRequest: null,
      activeTargetId: 'cortex',
      targets: {},
      revision: 0,
    };
    // Runs before anything is read: an older Cortex may still have the
    // standalone .app installed, holding the GitHub token this state wants.
    try {
      migrateStandaloneBuilder();
    } catch {
      /* a failed cleanup must never stop Builder from starting */
    }
    loadPersisted(state);
    globalThis.__cortexBuilderState = state;
  }
  return globalThis.__cortexBuilderState;
}

export function persistState(): void {
  const state = builderState();
  const targets: Record<string, PersistedTargetRecord> = {};
  for (const [id, record] of Object.entries(state.targets)) {
    targets[id] = {
      selectedRepo: record.selectedRepo,
      distributionRepo: record.distributionRepo,
      sourceSync: record.sourceSync,
      lastPublished: record.lastPublished,
      useOwnBuild: record.useOwnBuild,
    };
  }
  writePrivateJson(BUILDER_STATE_FILE, {
    version: 2,
    activeTargetId: state.activeTargetId,
    targets,
  } satisfies PersistedState);
}

/** Explicit user action only — never set as a side effect of a target simply
 *  existing or being selected. See lib/builder/product-channel.ts. */
export function setUseOwnBuild(targetId: string, value: boolean): void {
  targetRecord(targetId).useOwnBuild = value === true;
  persistState();
  bumpRevision();
}

/** Only app/api/builder/targets/route.ts calls this, after validating `id`
 *  against the compiled-in registry — never a raw request field. */
export function setActiveTargetId(id: string): void {
  const state = builderState();
  state.activeTargetId = id;
  persistState();
  bumpRevision();
}

export function bumpRevision(): number {
  const state = builderState();
  state.revision += 1;
  return state.revision;
}

export function requestBuilderOverlay(
  externalUrl: string | null = null,
  openOverlay = true,
): OverlayOpenRequest {
  const state = builderState();
  const request = {
    id: state.revision + 1,
    expiresAt: Date.now() + 15_000,
    externalUrl,
    openOverlay,
  } satisfies OverlayOpenRequest;
  state.overlayOpenRequest = request;
  bumpRevision();
  return request;
}

export function currentBuilderOverlayRequest(): OverlayOpenRequest | null {
  const request = builderState().overlayOpenRequest;
  return request && request.expiresAt > Date.now() ? request : null;
}

export interface BuilderConfig {
  githubDistributionRepoName: string;
  /** Create the distribution repository private instead of public. An existing
   *  repository is used as it is, whichever visibility it has. */
  githubDistributionPrivate: boolean;
  signingDirectory: string;
}

const DEFAULT_CONFIG: BuilderConfig = {
  githubDistributionRepoName: 'cortex-ai-sessions-dist',
  githubDistributionPrivate: false,
  signingDirectory: '',
};

function validSigningDirectory(directory: string): boolean {
  if (!directory || !path.isAbsolute(directory)) return false;
  try {
    return fs.statSync(directory).isDirectory()
      && fs.statSync(path.join(directory, 'notary.env')).isFile()
      && fs.statSync(path.join(directory, 'AuthKey.p8')).isFile();
  } catch {
    return false;
  }
}

export function builderConfig(): BuilderConfig {
  const local = readJsonFile<Partial<BuilderConfig>>(BUILDER_CONFIG_FILE, {});
  const config: BuilderConfig = {
    githubDistributionRepoName: process.env.CORTEX_BUILDER_DISTRIBUTION_REPO
      || local.githubDistributionRepoName || DEFAULT_CONFIG.githubDistributionRepoName,
    githubDistributionPrivate: process.env.CORTEX_BUILDER_DISTRIBUTION_PRIVATE
      ? /^(?:1|true|yes)$/i.test(process.env.CORTEX_BUILDER_DISTRIBUTION_PRIVATE)
      : local.githubDistributionPrivate === true,
    signingDirectory: process.env.CORTEX_BUILDER_SIGNING_DIR || local.signingDirectory || '',
  };
  if (!/^[A-Za-z0-9_.-]+$/.test(config.githubDistributionRepoName)
    || ['.', '..'].includes(config.githubDistributionRepoName)) {
    config.githubDistributionRepoName = DEFAULT_CONFIG.githubDistributionRepoName;
  }
  if (!validSigningDirectory(config.signingDirectory)) config.signingDirectory = '';
  return config;
}

export function updateBuilderConfig(patch: Partial<BuilderConfig>): BuilderConfig {
  const current = readJsonFile<Partial<BuilderConfig>>(BUILDER_CONFIG_FILE, {});
  writePrivateJson(BUILDER_CONFIG_FILE, { ...current, ...patch });
  return builderConfig();
}

export function signingDirectoryShape(): { configured: boolean; name: string | null } {
  const directory = builderConfig().signingDirectory;
  return {
    configured: validSigningDirectory(directory),
    name: directory ? path.basename(directory) : null,
  };
}

export { validSigningDirectory, BUILDER_DIR };
