// Human-in-the-loop gate for publish and retry.
//
// The cortex_builder MCP can *request* a release; it can never start one. A
// request validates everything the build needs, pins the exact repo/tag/commit
// (and which Builder target they belong to), and parks a single-use
// confirmation that expires after a short review window. Only a later
// conversational MCP decision turns it into a running job — for the target the
// confirmation was created for, even if the UI's active target changed while
// it was pending.

import crypto from 'crypto';
import { isBumpKind, type BumpKind } from './core';
import { builderState, bumpRevision, targetRecord, type Confirmation } from './store';
import { preflight, retryBuild, startBuild } from './release';
import { activeBuilderTarget } from './workspace';
import { requireBuilderTarget } from './targets';
import { effectiveMacArch } from './release-plan';
import { isMacArch, type MacArch } from './target-types';

const ARCH_LABEL: Record<MacArch, string> = { both: '', arm64: ' for Apple Silicon only', x64: ' for Intel only' };

// Voice confirmations often arrive after the agent has finished speaking and
// the user has had time to review the exact target. Five minutes keeps that
// natural loop usable while retaining a short-lived, single-use capability.
const CONFIRMATION_TTL_MS = 5 * 60_000;

export function publicConfirmation(value: Confirmation | null = builderState().confirmation) {
  if (!value) return null;
  return {
    id: value.id,
    targetId: value.targetId,
    type: value.type,
    status: value.status,
    summary: value.summary,
    repo: value.repo,
    publishRepo: value.publishRepo,
    tag: value.tag,
    commit: value.commit,
    signed: value.signed,
    buildDmg: value.buildDmg,
    buildWindows: value.buildWindows,
    ...(value.buildMacos ? { buildMacos: true } : {}),
    macArch: value.macArch,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    error: value.error || null,
  };
}

export function invalidateConfirmation(reason: string): void {
  const state = builderState();
  const pending = state.confirmation;
  if (!pending || !['pending', 'confirming'].includes(pending.status)) return;
  pending.status = 'invalidated';
  pending.error = reason;
  if (state.confirmationTimer) clearTimeout(state.confirmationTimer);
  state.confirmationTimer = null;
  bumpRevision();
}

function scheduleExpiry(id: string): void {
  const state = builderState();
  if (state.confirmationTimer) clearTimeout(state.confirmationTimer);
  state.confirmationTimer = setTimeout(() => {
    const pending = builderState().confirmation;
    if (pending?.id !== id || pending.status !== 'pending') return;
    pending.status = 'expired';
    bumpRevision();
  }, CONFIRMATION_TTL_MS);
  state.confirmationTimer.unref?.();
}

function createPendingConfirmation(
  input: Omit<Confirmation, 'id' | 'status' | 'createdAt' | 'expiresAt'>,
) {
  invalidateConfirmation('Replaced by a newer request');
  const state = builderState();
  const value: Confirmation = {
    ...input,
    id: crypto.randomUUID(),
    status: 'pending',
    createdAt: Date.now(),
    expiresAt: Date.now() + CONFIRMATION_TTL_MS,
  };
  state.confirmation = value;
  scheduleExpiry(value.id);
  bumpRevision();
  return publicConfirmation(value);
}

export interface PublishRequest {
  kind?: unknown;
  signed?: unknown;
  buildDmg?: unknown;
  buildWindows?: unknown;
  buildMacos?: unknown;
  macArch?: unknown;
  expectedTarget?: unknown;
  expectedRepo?: unknown;
  expectedTag?: unknown;
  expectedCommit?: unknown;
}

export class BuilderRequestError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export async function requestPublish(input: PublishRequest, target = activeBuilderTarget()) {
  const state = builderState();
  if (state.activeJob) throw new BuilderRequestError('A build is already running', 'JOB_ALREADY_RUNNING');
  const kind: BumpKind = isBumpKind(input.kind) ? input.kind : 'patch';
  const signed = Boolean(input.signed);
  const buildDmg = Boolean(input.buildDmg);
  const buildWindows = Boolean(input.buildWindows);
  const buildMacos = Boolean(input.buildMacos);
  const macArch = effectiveMacArch(target, isMacArch(input.macArch) ? input.macArch : 'both');
  const checked = await preflight(kind, signed, buildDmg, target, buildWindows, buildMacos);
  const prepared = targetRecord(target.id).preparedRelease;
  if (!checked.ok || !prepared) {
    throw new BuilderRequestError('Preflight failed', 'PREFLIGHT_REQUIRED');
  }
  if (input.expectedTarget !== target.id) {
    throw new BuilderRequestError('Release target changed. Read the candidate and ask again.', 'CANDIDATE_CHANGED');
  }
  // The agent has to have read the candidate it is asking to publish. Without
  // this, a candidate that moved between the read and the request would be
  // published under a tag or commit the user never saw.
  if (input.expectedRepo !== prepared.repo
    || input.expectedTag !== prepared.tag
    || input.expectedCommit !== prepared.commit) {
    throw new BuilderRequestError('Release candidate changed. Read the candidate and ask again.', 'CANDIDATE_CHANGED');
  }
  return createPendingConfirmation({
    targetId: target.id,
    type: 'publish',
    kind,
    repo: prepared.repo,
    publishRepo: prepared.publishRepo,
    tag: prepared.tag,
    commit: prepared.commit,
    signed,
    buildDmg,
    buildWindows,
    buildMacos,
    macArch,
    summary: `Publish ${prepared.tag} from ${prepared.repo}@${prepared.commit.slice(0, 12)} to ${prepared.publishRepo} (${target.displayName})${ARCH_LABEL[macArch]}${buildDmg ? ' with a DMG' : ''}${buildWindows ? ', plus a Windows installer built on GitHub Actions' : ''}${buildMacos ? ', plus the macOS apps built on GitHub Actions' : ''}${signed ? ' using Developer ID signing' : ''}?`,
  });
}

export function requestRetry(input: { signed?: unknown; buildDmg?: unknown; buildWindows?: unknown; buildMacos?: unknown; macArch?: unknown }, target = activeBuilderTarget()) {
  const state = builderState();
  if (state.activeJob) throw new BuilderRequestError('A build is already running', 'JOB_ALREADY_RUNNING');
  const lastJob = targetRecord(target.id).lastJob;
  if (!lastJob || !['error', 'stopped'].includes(lastJob.state)) {
    throw new BuilderRequestError('There is no failed build to retry', 'NO_RETRYABLE_JOB');
  }
  return createPendingConfirmation({
    targetId: target.id,
    type: 'retry',
    repo: lastJob.repo,
    publishRepo: lastJob.publishRepo,
    tag: lastJob.tag,
    commit: lastJob.commit,
    // A retry rebuilds what the failed job was asked for. Jobs recorded before
    // signing and architecture were kept fall back to the request.
    signed: typeof lastJob.signed === 'boolean' ? lastJob.signed : Boolean(input.signed),
    buildDmg: Boolean(input.buildDmg),
    buildWindows: Boolean(input.buildWindows),
    buildMacos: Boolean(input.buildMacos),
    macArch: effectiveMacArch(target, lastJob.macArch || (isMacArch(input.macArch) ? input.macArch : 'both')),
    summary: `Retry ${lastJob.tag} from ${lastJob.repo}@${lastJob.commit.slice(0, 12)} to ${lastJob.publishRepo} (${target.displayName})?`,
  });
}

export async function decideConfirmation(id: unknown, decision: unknown) {
  const state = builderState();
  const pending = state.confirmation;
  if (!pending || pending.id !== id) {
    throw new BuilderRequestError('Confirmation is no longer available', 'CONFIRMATION_EXPIRED');
  }
  if (pending.status !== 'pending' || Date.now() >= pending.expiresAt) {
    pending.status = 'expired';
    throw new BuilderRequestError('Confirmation has expired', 'CONFIRMATION_EXPIRED');
  }
  if (state.confirmationTimer) clearTimeout(state.confirmationTimer);
  state.confirmationTimer = null;
  if (decision !== 'confirm') {
    pending.status = 'denied';
    bumpRevision();
    return { confirmation: publicConfirmation(pending), job: null };
  }

  // Consume the capability before any asynchronous validation or process spawn,
  // so a second decide cannot ride the same confirmation into a second build.
  pending.status = 'confirming';
  bumpRevision();
  try {
    // Always the exact target the confirmation was created for — never
    // whichever target happens to be active in the UI right now.
    const target = requireBuilderTarget(pending.targetId);
    const job = pending.type === 'retry'
      ? await retryBuild(pending.signed, pending.buildDmg, target, pending.buildWindows, pending.macArch, Boolean(pending.buildMacos))
      : await startBuild(pending.kind || 'patch', pending.signed, pending.buildDmg, target, pending.buildWindows, pending.macArch, Boolean(pending.buildMacos));
    pending.status = 'started';
    bumpRevision();
    return { confirmation: publicConfirmation(pending), job };
  } catch (error) {
    pending.status = 'error';
    pending.error = String((error as Error)?.message || 'Release could not start').slice(0, 500);
    bumpRevision();
    throw error;
  }
}

/**
 * Consume a conversational confirmation. If the exact capability expired while
 * the user was reviewing it, recreate and consume the unchanged target
 * atomically. This prevents a valid later voice/text confirmation from turning
 * into an accidental second confirmation loop.
 */
export async function confirmConversationConfirmation(id: unknown) {
  const state = builderState();
  const previous = state.confirmation;
  if (!previous || previous.id !== id) {
    throw new BuilderRequestError('Confirmation is no longer available', 'CONFIRMATION_EXPIRED');
  }
  if (previous.status !== 'pending' && previous.status !== 'expired') {
    throw new BuilderRequestError('Confirmation is no longer available', 'CONFIRMATION_EXPIRED');
  }
  if (previous.status === 'pending' && Date.now() < previous.expiresAt) {
    return decideConfirmation(previous.id, 'confirm');
  }

  previous.status = 'expired';
  const builderTarget = requireBuilderTarget(previous.targetId);
  const recreated = previous.type === 'retry'
    ? requestRetry({ signed: previous.signed, buildDmg: previous.buildDmg, buildWindows: previous.buildWindows, buildMacos: previous.buildMacos, macArch: previous.macArch }, builderTarget)
    : await requestPublish({
      kind: previous.kind,
      signed: previous.signed,
      buildDmg: previous.buildDmg,
      buildWindows: previous.buildWindows,
      buildMacos: previous.buildMacos,
      macArch: previous.macArch,
      expectedTarget: previous.targetId,
      expectedRepo: previous.repo,
      expectedTag: previous.tag,
      expectedCommit: previous.commit,
    }, builderTarget);
  if (!recreated
    || recreated.repo !== previous.repo
    || recreated.tag !== previous.tag
    || recreated.commit !== previous.commit) {
    invalidateConfirmation('Release target changed while recreating confirmation');
    throw new BuilderRequestError('Release target changed. Review it before confirming.', 'CANDIDATE_CHANGED');
  }
  return decideConfirmation(recreated.id, 'confirm');
}
