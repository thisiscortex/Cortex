import path from 'node:path';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { InstalledAppError } from './errors';
import {
  INSTALLED_APP_SUPPORTED_PROVIDERS,
  INSTALLED_APP_LLM_PROVIDERS,
  INSTALLED_APP_ICON_SYMBOLS,
  type InstalledAppIcon,
  type InstalledAppPermissionLevel,
  type InstalledAppPrivilegedAction,
  type InstalledAppRecord,
  type InstalledAppRuntimeRecord,
  type InstalledAppsIndex,
  type InstalledAppSupportedProvider,
  type InstalledAppLlmProvider,
} from './types';

const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const COLOR = /^#[a-f0-9]{6}$/i;
const PRIVILEGED_ACTIONS = new Set<InstalledAppPrivilegedAction>(['files.read', 'files.write', 'files.delete', 'process.run']);

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InstalledAppError(`${label} must be an object.`, 'installed_app_state_invalid', 500);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\0\r\n]/.test(value)) {
    throw new InstalledAppError(`${label} is invalid.`, 'installed_app_state_invalid', 500);
  }
  return value.trim();
}

function iso(value: unknown): string {
  const result = text(value, 64, 'Timestamp');
  if (!Number.isFinite(Date.parse(result))) throw new InstalledAppError('Timestamp is invalid.', 'installed_app_state_invalid', 500);
  return result;
}

export function normalizeInstalledAppTitle(value: unknown, fallback = 'Untitled app'): string {
  if (typeof value !== 'string') return fallback;
  const title = value.replace(/[\0\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return title || fallback;
}

export function normalizeInstalledAppIcon(value: unknown, title: string): InstalledAppIcon {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const background = typeof source.background === 'string' && COLOR.test(source.background)
    ? source.background.toLowerCase()
    : '#6d5dfc';
  const accent = typeof source.accent === 'string' && COLOR.test(source.accent)
    ? source.accent.toLowerCase()
    : '#ffffff';
  const fallback = title.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'A';
  const glyph = typeof source.glyph === 'string'
    ? source.glyph.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || fallback
    : fallback;
  const symbol = INSTALLED_APP_ICON_SYMBOLS.includes(source.symbol as InstalledAppIcon['symbol'])
    ? source.symbol as InstalledAppIcon['symbol']
    : 'letters';
  return { background, accent, glyph, symbol };
}

export function parseProvider(value: unknown): InstalledAppSupportedProvider {
  if (!INSTALLED_APP_SUPPORTED_PROVIDERS.includes(value as InstalledAppSupportedProvider)) {
    throw new InstalledAppError('That provider is not supported for installed apps yet.', 'installed_app_provider_unsupported', 409);
  }
  return value as InstalledAppSupportedProvider;
}

export function parseLlmProvider(value: unknown): InstalledAppLlmProvider {
  if (!INSTALLED_APP_LLM_PROVIDERS.includes(value as InstalledAppLlmProvider)) {
    throw new InstalledAppError('That LLM provider is not supported for installed apps.', 'installed_app_llm_provider_unsupported', 409);
  }
  return value as InstalledAppLlmProvider;
}

export function parseEngineKind(value: unknown): EngineKind {
  if (!ENGINE_KINDS.includes(value as EngineKind)) {
    throw new InstalledAppError('The source provider is invalid.', 'installed_app_provider_invalid');
  }
  return value as EngineKind;
}

export function parsePermissionLevel(value: unknown): InstalledAppPermissionLevel {
  if (value !== 1 && value !== 2 && value !== 3) {
    throw new InstalledAppError('The permission level is invalid.', 'installed_app_permission_invalid');
  }
  return value;
}

export function parseInstalledAppRecord(value: unknown): InstalledAppRecord {
  const app = record(value, 'Installed app');
  const source = record(app.source, 'Installed app source');
  const grant = record(app.grant, 'Installed app grant');
  const title = normalizeInstalledAppTitle(app.title);
  const id = text(app.id, 64, 'Installed app id');
  if (!APP_ID.test(id)) throw new InstalledAppError('Installed app id is invalid.', 'installed_app_state_invalid', 500);
  const snapshotHash = text(app.snapshotHash, 64, 'Snapshot hash');
  const sourceHash = app.sourceHash === undefined ? snapshotHash : text(app.sourceHash, 64, 'Source hash');
  const grantHash = text(grant.hash, 64, 'Grant hash');
  if (!HASH.test(snapshotHash) || !HASH.test(sourceHash) || !HASH.test(grantHash)) throw new InstalledAppError('Snapshot hash is invalid.', 'installed_app_state_invalid', 500);
  const noPromptActions = Array.isArray(grant.noPromptActions)
    ? grant.noPromptActions.filter((action): action is InstalledAppPrivilegedAction => PRIVILEGED_ACTIONS.has(action as InstalledAppPrivilegedAction))
    : [];
  const externalOrigins = Array.isArray(app.externalOrigins)
    ? [...new Set(app.externalOrigins.flatMap((origin) => {
      if (typeof origin !== 'string') return [];
      try {
        const parsed = new URL(origin);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? [parsed.origin] : [];
      } catch { return []; }
    }))].sort()
    : [];
  const sourceOrigin = source.origin === 'authored' ? 'authored' : 'downloaded';
  const legacyLlmProvider = app.llmProvider === undefined ? undefined : parseLlmProvider(app.llmProvider);
  const projectCopyPath = source.projectCopyPath === undefined ? undefined : text(source.projectCopyPath, 4096, 'Project copy path');
  if (projectCopyPath !== undefined && !path.isAbsolute(projectCopyPath)) {
    throw new InstalledAppError('Project copy path is invalid.', 'installed_app_state_invalid', 500);
  }
  const level = parsePermissionLevel(grant.level);
  if (level === 3 && sourceOrigin !== 'authored') {
    throw new InstalledAppError('Downloaded apps cannot hold full computer access.', 'installed_app_state_invalid', 500);
  }
  let runtime: InstalledAppRuntimeRecord | undefined;
  if (app.runtime !== undefined) {
    const native = record(app.runtime, 'Installed app runtime');
    const runtimeSourceHash = text(native.sourceHash, 64, 'Runtime source hash');
    const lockHash = text(native.lockHash, 64, 'Runtime lock hash');
    const binaryHash = text(native.binaryHash, 64, 'Runtime binary hash');
    const artifactHash = text(native.artifactHash, 64, 'Runtime artifact hash');
    const runtimeIdentity = (native.kind === 'electron' && native.adapterId === 'cortex-electron-v1')
      || (native.kind === 'tauri' && native.adapterId === 'cortex-tauri-v1');
    if (!runtimeIdentity || native.receiptVersion !== 1
      || !HASH.test(runtimeSourceHash) || !HASH.test(lockHash) || !HASH.test(binaryHash) || !HASH.test(artifactHash)) {
      throw new InstalledAppError('Installed app runtime is invalid.', 'installed_app_state_invalid', 500);
    }
    runtime = {
      kind: native.kind as InstalledAppRuntimeRecord['kind'],
      adapterId: native.adapterId as InstalledAppRuntimeRecord['adapterId'],
      adapterVersion: text(native.adapterVersion, 64, 'Runtime adapter version'),
      sourceHash: runtimeSourceHash,
      lockHash,
      binaryHash,
      artifactHash,
      bundleId: text(native.bundleId, 256, 'Runtime bundle id'),
      productName: text(native.productName, 80, 'Runtime product name'),
      architecture: text(native.architecture, 32, 'Runtime architecture'),
      receiptVersion: 1,
      installedAt: iso(native.installedAt),
      validatedAt: iso(native.validatedAt),
    };
  }
  return {
    id,
    title,
    icon: normalizeInstalledAppIcon(app.icon, title),
    revision: Number.isSafeInteger(app.revision) && Number(app.revision) >= 1 ? Number(app.revision) : 1,
    snapshotHash,
    sourceHash,
    source: {
      provider: parseProvider(source.provider),
      slug: text(source.slug, 512, 'Source slug'),
      sessionId: text(source.sessionId, 256, 'Source session id'),
      path: text(source.path, 4096, 'Source path'),
      ...(projectCopyPath === undefined ? {} : { projectCopyPath }),
      origin: sourceOrigin,
    },
    ...(legacyLlmProvider === undefined ? {} : { llmProvider: legacyLlmProvider }),
    externalOrigins,
    grant: {
      level,
      hash: grantHash,
      noPromptActions: level === 3 ? noPromptActions : [],
    },
    ...(runtime ? { runtime } : {}),
    installedAt: iso(app.installedAt),
    updatedAt: iso(app.updatedAt),
  };
}

export function parseInstalledAppsIndex(value: unknown): InstalledAppsIndex {
  const index = record(value, 'Installed apps index');
  if (index.version !== 1 || !Array.isArray(index.apps)) {
    throw new InstalledAppError('Installed apps index is invalid.', 'installed_app_state_invalid', 500);
  }
  const apps = index.apps.map(parseInstalledAppRecord);
  const ids = new Set(apps.map((app) => app.id));
  if (ids.size !== apps.length) throw new InstalledAppError('Installed app ids are duplicated.', 'installed_app_state_invalid', 500);
  return { version: 1, apps };
}
