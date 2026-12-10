import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getEngine } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { detectorFor } from './detectors';
import { InstalledAppError } from './errors';
import { normalizeInstalledAppIcon, normalizeInstalledAppTitle, parseEngineKind, parseProvider } from './schema';
import { createInstalledAppSnapshot, persistInstalledAppSnapshot, resolveInstalledAppHtmlPath, vendorInstalledAppExternalAssets } from './snapshot';
import { listInstalledApps, pruneInstalledAppSnapshot, readInstalledApp, removeInstalledApp, saveInstalledApp } from './store';
import type {
  InstalledAppRecord,
  InstalledAppSourceIdentity,
  InstalledAppSupportedProvider,
  InstalledAppPermissionLevel,
  InstalledAppPrivilegedAction,
} from './types';
import { inspectInstalledAppLlmIntegration } from './llm-integration';
import { installedAppSourceLocation, persistInstalledAppProjectCopy } from './project-copy';
import { detectMiniAppProject } from './project-detector';
import { decideMiniAppRuntime } from './runtime-decision';
import { inspectLocalRuntimeSource } from './local-runtime/inspect';
import { resolveEntryOrigin } from './entry-authorship';

export interface InstalledAppInstallInput extends InstalledAppSourceIdentity {
  title?: unknown;
  icon?: unknown;
  updateAppId?: unknown;
  /** Set only by Electron main after the native Save & Install confirmation. */
  projectCopyConfirmed?: unknown;
}

function requiredText(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\0\r\n]/.test(value)) {
    throw new InstalledAppError(`${label} is invalid.`, 'installed_app_request_invalid');
  }
  return value.trim();
}

function sourceInput(input: InstalledAppSourceIdentity): InstalledAppSourceIdentity {
  return {
    provider: parseEngineKind(input.provider),
    slug: requiredText(input.slug, 512, 'Session slug'),
    sessionId: requiredText(input.sessionId, 256, 'Session id'),
    path: requiredText(input.path, 4096, 'Artifact path'),
  };
}

function canonicalCandidate(candidate: string): string | null {
  try { return fs.realpathSync(path.resolve(candidate)); } catch { return null; }
}

export function inspectInstalledAppSource(input: InstalledAppSourceIdentity) {
  const source = sourceInput(input);
  const detector = detectorFor(source.provider);
  const engine = getEngine(source.provider);
  const cwd = engine.getProjectDirectory?.(source.slug);
  if (!cwd || !path.isAbsolute(cwd)) {
    throw new InstalledAppError('The session working directory is unavailable.', 'installed_app_session_directory_missing', 409);
  }
  let conversation;
  try { conversation = engine.readSession(source.slug, source.sessionId, { full: true }); } catch {
    throw new InstalledAppError('The source session could not be read.', 'installed_app_session_unavailable', 404);
  }
  const canonical = resolveInstalledAppHtmlPath(source.path);
  const detections = detector.detect({ conversation, cwd });
  const presented = detections.find((candidate) => canonicalCandidate(candidate.path) === canonical);
  if (!presented) {
    throw new InstalledAppError('This session does not show the agent creating or presenting that HTML artifact.', 'installed_app_provenance_missing', 403);
  }
  const location = installedAppSourceLocation(canonical, cwd);
  const project = detectMiniAppProject({ htmlPath: canonical, sessionCwd: cwd });
  const evidence = resolveEntryOrigin(presented, detector.writes({ conversation, cwd }), project.projectRoot);
  const snapshot = createInstalledAppSnapshot(canonical, {
    projectRoot: project.projectRoot,
    include: project.manifest?.include,
  });
  const runtimeDecision = decideMiniAppRuntime({
    project,
    sourceHash: snapshot.hash,
    detectedCapabilities: project.manifest?.capabilities,
  });
  const nativeSource = inspectLocalRuntimeSource({ project, decision: runtimeDecision, origin: evidence.origin });
  return {
    sessionCwd: fs.realpathSync(cwd),
    source: {
      provider: parseProvider(source.provider),
      slug: source.slug,
      sessionId: source.sessionId,
      path: canonical,
      origin: evidence.origin,
    },
    evidence: evidence.evidence,
    snapshot,
    location,
    project,
    runtimeDecision,
    nativeSource,
    llmIntegration: inspectInstalledAppLlmIntegration(snapshot.html, [
      ...snapshot.assets,
      ...(snapshot.projectFiles ?? []),
    ].flatMap((file) => {
      if (!/(?:javascript|html)/i.test(file.mime)) return [];
      try { return [new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)]; } catch { return []; }
    })),
  };
}

export function installArtifactAsApp(input: InstalledAppInstallInput): InstalledAppRecord {
  const inspected = inspectInstalledAppSource(input);
  if (inspected.llmIntegration.blocked) {
    if (inspected.llmIntegration.directLlmBlocked) {
      throw new InstalledAppError('This HTML app asks for a direct model credential or endpoint. Update it to use window.cortexApp.llm.invoke before installing.', 'installed_app_direct_llm_forbidden', 409);
    }
    throw new InstalledAppError('This HTML app uses browser notifications, which are disabled in installed apps. Update it to request level 2 and call window.cortexApp.notifications.show.', 'installed_app_browser_notification_forbidden', 409);
  }
  const exact = listInstalledApps().find((app) => app.source.provider === inspected.source.provider
    && app.source.sessionId === inspected.source.sessionId
    && app.source.path === inspected.source.path);
  let existing = exact;
  if (input.updateAppId !== undefined && input.updateAppId !== null && input.updateAppId !== '') {
    const updateAppId = requiredText(input.updateAppId, 64, 'Installed app update target');
    const target = readInstalledApp(updateAppId);
    if (!target) throw new InstalledAppError('The app selected for update was not found.', 'installed_app_update_target_missing', 404);
    if (target.source.provider !== inspected.source.provider || target.source.sessionId !== inspected.source.sessionId) {
      throw new InstalledAppError('An app can be updated from another artifact only inside the same provider session.', 'installed_app_update_lineage_mismatch', 409);
    }
    if (exact && exact.id !== target.id) {
      throw new InstalledAppError('That artifact is already installed as a different app.', 'installed_app_update_target_conflict', 409);
    }
    existing = target;
  }
  let projectCopyPath: string | undefined;
  if (inspected.location.requiresProjectCopy) {
    const previouslyConfirmed = existing?.source.path === inspected.source.path && !!existing.source.projectCopyPath;
    if (input.projectCopyConfirmed !== true && !previouslyConfirmed) {
      throw new InstalledAppError(
        'Save this app to the current project before installing it.',
        'installed_app_project_copy_required',
        409,
      );
    }
    projectCopyPath = previouslyConfirmed && existing?.sourceHash === inspected.snapshot.hash
      ? existing.source.projectCopyPath
      : persistInstalledAppProjectCopy({
        snapshot: inspected.snapshot,
        projectRoot: inspected.location.projectRoot,
        sourceIdentity: `${inspected.source.provider}\0${inspected.source.sessionId}\0${inspected.source.path}`,
      });
  }
  persistInstalledAppSnapshot(inspected.snapshot);
  const now = new Date().toISOString();
  const title = normalizeInstalledAppTitle(input.title, inspected.snapshot.title);
  const hashChanged = existing ? existing.sourceHash !== inspected.snapshot.hash : false;
  const pathChanged = existing ? existing.source.path !== inspected.source.path : false;
  const previousSnapshotHash = existing?.snapshotHash;
  const saved = saveInstalledApp({
    id: existing?.id ?? randomUUID(),
    title,
    icon: normalizeInstalledAppIcon(input.icon ?? existing?.icon, title),
    revision: existing ? existing.revision + (hashChanged || pathChanged ? 1 : 0) : 1,
    snapshotHash: inspected.snapshot.hash,
    sourceHash: inspected.snapshot.hash,
    source: { ...inspected.source, ...(projectCopyPath ? { projectCopyPath } : {}) },
    externalOrigins: inspected.snapshot.externalOrigins,
    grant: existing && !hashChanged
      ? existing.grant
      : { level: 1, hash: inspected.snapshot.hash, noPromptActions: [] },
    ...(existing?.runtime ? { runtime: existing.runtime } : {}),
    installedAt: existing?.installedAt ?? now,
    updatedAt: now,
  });
  if (previousSnapshotHash && previousSnapshotHash !== saved.snapshotHash) pruneInstalledAppSnapshot(previousSnapshotHash);
  return saved;
}

export function updateArtifactApp(id: string): InstalledAppRecord {
  const existing = readInstalledApp(id);
  if (!existing) throw new InstalledAppError('That installed app was not found.', 'installed_app_not_found', 404);
  return installArtifactAsApp({
    ...existing.source,
    title: existing.title,
    icon: existing.icon,
  });
}

export function uninstallArtifactApp(id: string): InstalledAppRecord {
  const removed = removeInstalledApp(id);
  if (!removed) throw new InstalledAppError('That installed app was not found.', 'installed_app_not_found', 404);
  return removed;
}

const PRIVILEGED_ACTIONS = new Set<InstalledAppPrivilegedAction>(['files.read', 'files.write', 'files.delete', 'process.run']);

export async function setInstalledAppGrant(
  id: string,
  level: InstalledAppPermissionLevel,
  noPromptActions: readonly unknown[] = [],
): Promise<InstalledAppRecord> {
  const existing = readInstalledApp(id);
  if (!existing) throw new InstalledAppError('That installed app was not found.', 'installed_app_not_found', 404);
  if (level !== 1 && level !== 2 && level !== 3) throw new InstalledAppError('The permission level is invalid.', 'installed_app_permission_invalid');
  if (level === 3 && existing.source.origin !== 'authored') {
    throw new InstalledAppError('Full computer access is available only to apps authored on this computer.', 'installed_app_full_access_forbidden', 403);
  }
  let snapshotHash = existing.snapshotHash;
  if (level === 3 && existing.externalOrigins.length) {
    const vendored = await vendorInstalledAppExternalAssets(existing.snapshotHash, existing.externalOrigins);
    persistInstalledAppSnapshot(vendored);
    snapshotHash = vendored.hash;
  }
  const remembered = level === 3
    ? [...new Set(noPromptActions.filter((action): action is InstalledAppPrivilegedAction => PRIVILEGED_ACTIONS.has(action as InstalledAppPrivilegedAction)))].sort()
    : [];
  const updated = saveInstalledApp({
    ...existing,
    snapshotHash,
    grant: { level, hash: snapshotHash, noPromptActions: remembered },
    updatedAt: new Date().toISOString(),
  });
  if (snapshotHash !== existing.snapshotHash) pruneInstalledAppSnapshot(existing.snapshotHash);
  return updated;
}

export function installedAppProviderSupported(provider: EngineKind): provider is InstalledAppSupportedProvider {
  try { parseProvider(provider); return true; } catch { return false; }
}
