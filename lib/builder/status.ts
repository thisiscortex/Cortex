// The single read model the overlay and the cortex_builder MCP both consume.
// Nothing here may carry a token: this shape is returned to the renderer.

import { electronDevelopRunProgress, type ElectronDevelopRunProgress } from './develop-run';
import crypto from 'crypto';
import fs from 'fs';
import { BUILDER_MCP_TOKEN_FILE } from '../paths';
import { authStatus, type AuthStatus } from './auth';
import { ghEnvironment, type GhEnvironment } from './gh-cli';
import { publicConfirmation } from './confirmations';
import { currentJob, effectiveCapabilities, retryBlock } from './release';
import { supportsSingleMacArch } from './release-plan';
import { ensureWindowsPolling } from './windows-cloud';
import { ensureMacosPolling } from './macos-cloud';
import { newRepositoryUrl, peekTargetSourceMode, publicRepositoryShape, reconcileDistributionRepository, remoteBranchHead, targetDistributionRepoName } from './repositories';
import { officialRepository, type SourceMode } from './source-mode';
import {
  activeTargetRecord,
  builderConfig,
  builderState,
  currentBuilderOverlayRequest,
  ensurePrivateDir,
  signingDirectoryShape,
  targetRecord,
  type JobSnapshot,
  type ReleaseCandidate,
  type Repository,
} from './store';
import { writePrivateStateFile } from '../private-state';
import { activeBuilderTarget, developWorkspaceState, type DevelopWorkspaceState } from './workspace';
import { BUILDER_TARGETS } from './targets';
import path from 'path';

export interface BuilderStatusTarget {
  id: string;
  displayName: string;
  productId: string;
  hasDev: boolean;
  capabilities: ('dmg' | 'signing')[];
  /** Can release Apple Silicon or Intel on its own. */
  singleMacArch: boolean;
  selectedRepository: ReturnType<typeof publicRepositoryShape>;
  lastPublished: { repo: string; tag: string; at: number } | null;
  useOwnBuild: boolean;
}

export interface BuilderStatus {
  revision: number;
  platformSupported: boolean;
  /** The OS releasing: a Windows host builds the Windows release only. */
  hostPlatform: NodeJS.Platform;
  /** The GitHub CLI state the sign-in step needs (no token). */
  github: GhEnvironment;
  distributionRepoName: string;
  /** Name Builder uses for the source repository it creates (or forks) on request. */
  sourceRepoName: string;
  /** "private": Builder creates a private repository holding a squashed copy.
   *  "fork": the official repository is public and Builder forks (and stars)
   *  it. null while Builder is still asking GitHub. */
  sourceMode: SourceMode | null;
  /** owner/repo the source is cut from (what a fork forks and Builder stars). */
  officialRepo: string;
  /** Links the user follows to give Builder access to just the repositories it
   *  needs. Shared by the overlay and the MCP so both guide the same way. */
  setupLinks: { createSourceRepo: string | null; createReleaseRepo: string | null };
  signingDirectory: { configured: boolean; name: string | null };
  auth: AuthStatus;
  selectedRepository: ReturnType<typeof publicRepositoryShape>;
  /** Last commit Builder pushed to the selected repository, so a caller can tell
   *  an already-synced checkout from one that never left the machine. */
  sourceSync: { repository: string; commit: string } | null;
  /** The selected repository's default-branch head on GitHub, checked only
   *  while sourceSync is empty (pushed from another machine, before a
   *  reinstall, or a fork that already has code). commit null: GitHub has no
   *  such branch yet, so the first sync is required. null: not checked or
   *  GitHub could not be reached. */
  remoteBranch: { repository: string; commit: string | null } | null;
  releaseCandidate: ReleaseCandidate | null;
  confirmation: ReturnType<typeof publicConfirmation>;
  overlayOpenRequest: ReturnType<typeof currentBuilderOverlayRequest>;
  job: JobSnapshot | null;
  /** Set when the last failed job can no longer be retried as it was. */
  retryBlock: ReturnType<typeof retryBlock>;
  /** The active target's Builder-owned development app, tail-free (see
   *  electronDevelopRunProgress); null until one has been started. */
  developRun: ElectronDevelopRunProgress | null;
  workspace: DevelopWorkspaceState;
  lastPublished: { repo: string; tag: string; at: number } | null;
  useOwnBuild: boolean;
  /** Every target Builder can clone/develop/release, and which one the
   *  workspace/develop-run fields above reflect — set only via
   *  POST /api/builder/targets. */
  targets: BuilderStatusTarget[];
  activeTargetId: string;
}

/**
 * A deliberately small, token-free read model for an in-flight release. Voice
 * steering reads this directly from Builder's process state rather than asking
 * the durable agent to rediscover it while its earlier release turn is still
 * running. Do not add the job tail here: it can contain arbitrary child-process
 * output and belongs only in Builder's owner-only job log.
 */
export interface BuilderVoiceProgress {
  state: JobSnapshot['state'];
  phase: string;
  tag: string;
  elapsedSeconds: number;
  hasError: boolean;
}

export function builderVoiceProgress(): BuilderVoiceProgress | null {
  const job = currentJob();
  if (!job) return null;
  return {
    state: job.state,
    phase: job.phase.slice(0, 120),
    tag: job.tag,
    elapsedSeconds: Math.max(0, Math.floor(((job.completedAt || Date.now()) - job.startedAt) / 1_000)),
    // A raw job error may carry a command's untrusted output. Voice only needs
    // to know that the job failed; the user can inspect the detailed error in
    // Builder's visible job panel.
    hasError: Boolean(job.error),
  };
}

// The overlay polls status every few seconds; GitHub is asked at most once a
// minute per repository, and a slow answer never holds the status up long.
const REMOTE_BRANCH_TTL_MS = 60_000;
const REMOTE_BRANCH_TIMEOUT_MS = 4_000;
const remoteBranchCache = new Map<string, { at: number; commit: string | null }>();

async function cachedRemoteBranch(repo: Repository): Promise<BuilderStatus['remoteBranch']> {
  const key = `${repo.fullName}#${repo.defaultBranch}`;
  const cached = remoteBranchCache.get(key);
  if (cached && Date.now() - cached.at < REMOTE_BRANCH_TTL_MS) return { repository: repo.fullName, commit: cached.commit };
  try {
    const commit = await remoteBranchHead(repo, AbortSignal.timeout(REMOTE_BRANCH_TIMEOUT_MS));
    remoteBranchCache.set(key, { at: Date.now(), commit });
    return { repository: repo.fullName, commit };
  } catch (error) {
    console.warn('[builder] remote branch check failed', { repository: repo.fullName, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export async function builderStatus(): Promise<BuilderStatus> {
  const state = builderState();
  const config = builderConfig();
  const activeTarget = activeBuilderTarget();
  reconcileDistributionRepository(activeTarget);
  // Resume following cloud builds that a restart interrupted.
  ensureWindowsPolling();
  ensureMacosPolling();
  const auth = authStatus();
  const record = activeTargetRecord();
  // The selected repository, the last sync and the candidate all belong to the
  // connected account. Once that account is gone — signed out, token revoked,
  // state file left over from an earlier install — reporting them would show
  // later steps as finished while the flow cannot actually continue.
  const connected = auth.connected;
  const sourceMode = peekTargetSourceMode(activeTarget);
  return {
    revision: state.revision,
    platformSupported: (activeTarget.preflight.hostPlatforms || ['darwin']).includes(process.platform),
    hostPlatform: process.platform,
    github: await ghEnvironment(),
    distributionRepoName: targetDistributionRepoName(activeTarget),
    sourceRepoName: activeTarget.release.sourceRepoName,
    sourceMode,
    officialRepo: officialRepository(activeTarget),
    setupLinks: {
      createSourceRepo: sourceMode === 'fork'
        ? `https://github.com/${officialRepository(activeTarget)}/fork`
        : auth.user?.login
        ? newRepositoryUrl(auth.user.login, activeTarget.release.sourceRepoName, 'private', `${activeTarget.displayName} source synced by Cortex Builder.`)
        : null,
      createReleaseRepo: auth.user?.login
        ? newRepositoryUrl(auth.user.login, targetDistributionRepoName(activeTarget), 'public', `Public ${activeTarget.displayName} builds published by Cortex Builder.`)
        : null,
    },
    signingDirectory: signingDirectoryShape(),
    auth,
    selectedRepository: connected ? publicRepositoryShape(record.selectedRepo) : null,
    sourceSync: connected ? record.sourceSync : null,
    remoteBranch: connected && record.selectedRepo && !record.sourceSync ? await cachedRemoteBranch(record.selectedRepo) : null,
    releaseCandidate: connected ? record.currentCandidate : null,
    confirmation: publicConfirmation(),
    overlayOpenRequest: currentBuilderOverlayRequest(),
    job: currentJob(),
    retryBlock: connected ? retryBlock() : null,
    developRun: electronDevelopRunProgress(activeTarget),
    workspace: await developWorkspaceState(),
    lastPublished: connected ? record.lastPublished : null,
    useOwnBuild: record.useOwnBuild,
    targets: BUILDER_TARGETS.map((target) => {
      const targetState = targetRecord(target.id);
      return {
        id: target.id,
        displayName: target.displayName,
        productId: target.productId,
        hasDev: Boolean(target.dev),
        capabilities: effectiveCapabilities(target),
        /** Can release Apple Silicon or Intel on its own. */
        singleMacArch: supportsSingleMacArch(target),
        selectedRepository: connected ? publicRepositoryShape(targetState.selectedRepo) : null,
        lastPublished: connected ? targetState.lastPublished : null,
        useOwnBuild: targetState.useOwnBuild,
      };
    }),
    activeTargetId: activeTarget.id,
  };
}

/** Shared secret handed only to the cortex_builder MCP child. It lets
 *  /api/builder tell a conversational MCP confirmation apart from a renderer
 *  click, which is deliberately not an approval path. */
export function builderMcpToken(): string {
  try {
    const existing = fs.readFileSync(BUILDER_MCP_TOKEN_FILE, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* mint one below */
  }
  const token = crypto.randomBytes(32).toString('hex');
  ensurePrivateDir(path.dirname(BUILDER_MCP_TOKEN_FILE));
  writePrivateStateFile(BUILDER_MCP_TOKEN_FILE, `${token}\n`);
  return token;
}

export function isBuilderMcpToken(supplied: unknown): boolean {
  const value = String(supplied || '');
  if (!value) return false;
  const expected = builderMcpToken();
  const suppliedBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
}
