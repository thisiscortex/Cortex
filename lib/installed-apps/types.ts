import type { EngineKind } from '@/lib/engines/types';

export const INSTALLED_APP_SUPPORTED_PROVIDERS = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'] as const;
export type InstalledAppSupportedProvider = (typeof INSTALLED_APP_SUPPORTED_PROVIDERS)[number];
/** Legacy index compatibility only. Miniapps now use Cortex's shared AG-UI selection. */
export const INSTALLED_APP_LLM_PROVIDERS = ['claude', 'codex', 'grok', 'meta', 'antigravity'] as const;
export type InstalledAppLlmProvider = (typeof INSTALLED_APP_LLM_PROVIDERS)[number];
export type InstalledAppOrigin = 'authored' | 'downloaded';
export type InstalledAppPermissionLevel = 1 | 2 | 3;
export type InstalledAppPrivilegedAction = 'files.read' | 'files.write' | 'files.delete' | 'process.run';

export const INSTALLED_APP_ICON_SYMBOLS = ['letters', 'spark', 'wallet', 'chart', 'orbit', 'grid', 'pulse', 'shield', 'code'] as const;
export type InstalledAppIconSymbol = (typeof INSTALLED_APP_ICON_SYMBOLS)[number];

export interface InstalledAppIcon {
  background: string;
  accent: string;
  glyph: string;
  symbol: InstalledAppIconSymbol;
}

export interface InstalledAppSource {
  provider: InstalledAppSupportedProvider;
  slug: string;
  sessionId: string;
  path: string;
  /** Immutable, host-created Project copy when the authored source lived outside both Project and Home. */
  projectCopyPath?: string;
  origin: InstalledAppOrigin;
}

export interface InstalledAppGrant {
  level: InstalledAppPermissionLevel;
  hash: string;
  noPromptActions: InstalledAppPrivilegedAction[];
}

export interface InstalledAppRuntimeRecord {
  kind: 'electron' | 'tauri';
  adapterId: 'cortex-electron-v1' | 'cortex-tauri-v1';
  adapterVersion: string;
  sourceHash: string;
  lockHash: string;
  binaryHash: string;
  artifactHash: string;
  bundleId: string;
  productName: string;
  architecture: string;
  receiptVersion: 1;
  installedAt: string;
  validatedAt: string;
}

export interface InstalledAppRecord {
  id: string;
  title: string;
  icon: InstalledAppIcon;
  /** User-visible source revision. It increments when content or source path changes. */
  revision: number;
  snapshotHash: string;
  /** Hash of the current source-file snapshot before level-3 vendoring. */
  sourceHash: string;
  source: InstalledAppSource;
  /** Deprecated saved choice from pre-unified builds; accepted but never used. */
  llmProvider?: InstalledAppLlmProvider;
  externalOrigins: string[];
  grant: InstalledAppGrant;
  /** Last-known-good native runtime. It may remain on an older sourceHash until a verified update swaps successfully. */
  runtime?: InstalledAppRuntimeRecord;
  installedAt: string;
  updatedAt: string;
}

export interface InstalledAppsIndex {
  version: 1;
  apps: InstalledAppRecord[];
}

export interface InstalledAppSourceIdentity {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  path: string;
}

export interface InstalledAppDetection {
  path: string;
  origin: InstalledAppOrigin;
  evidence: string;
}

export interface InstalledAppSnapshot {
  hash: string;
  html: string;
  title: string;
  externalOrigins: string[];
  assets: Array<{ name: string; bytes: Buffer; mime: string }>;
  /** Present only for dependency graphs that cannot use the legacy flat asset layout. */
  projectFiles?: Array<{ path: string; bytes: Buffer; mime: string }>;
}

export function isInstalledAppSupportedProvider(value: unknown): value is InstalledAppSupportedProvider {
  return INSTALLED_APP_SUPPORTED_PROVIDERS.includes(value as InstalledAppSupportedProvider);
}
