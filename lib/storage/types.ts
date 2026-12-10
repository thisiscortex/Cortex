/**
 * Shape of `GET /api/storage`. It mirrors Claude Desktop's device-storage
 * summary (code / runtime / app) and never contains a path.
 */
export interface StorageUsage {
  computedAt: number;
  /** Claude sessions; absent when the Claude session store cannot be read. */
  code?: {
    sessionCount: number;
    /** Session transcripts and their per-session artifacts. */
    transcriptsBytes: number;
    /** Cortex's own per-session metadata. */
    recordsBytes: number;
  };
  /** Codex sessions; absent when Codex has no session store on this computer. */
  codex?: {
    sessionCount: number;
    /** Rollout files, live and archived. */
    sessionsBytes: number;
    /** Everything else Codex keeps in its home folder (databases, plugins, packages, logs). */
    otherBytes: number;
  };
  /** Local AI models in the shared stores (Hugging Face, Ollama, Whisper, GGUF); absent when none are on disk. */
  models?: {
    modelCount: number;
    hfBytes: number;
    ollamaBytes: number;
    /** Whisper checkpoints plus Cortex's GGUF and GGML files. */
    otherBytes: number;
  };
  /**
   * The other providers' own session stores (Meta, Local, Grok, Kimi, Antigravity); a provider
   * with no store on this computer is absent. Claude and Codex keep their dedicated groups above.
   */
  providers?: ProviderUsage[];
  runtime: {
    claudeCodeVersionCount: number;
    claudeCodeBytes: number;
    appsBytes: number;
    /** Installed App Store apps and what each uses, largest first; absent when the list could not be read. */
    apps?: Array<{ id: string; bytes: number }>;
    voiceBytes: number;
    /** Every other folder in Cortex's state folder (scripts, builder, dependencies, caches). */
    otherBytes: number;
  };
  /**
   * Cortex's own leftovers in the system temp folders (`/tmp` and `os.tmpdir()`):
   * scratch folders of Cortex, the agent CLIs it runs and their uploads. Absent
   * when there are none. Other programs' temp files are never counted.
   */
  temp?: TempUsage;
  /** Absent outside Electron, where the web caches do not exist. */
  app?: {
    webCacheBytes: number;
    browserPanesBytes: number;
    logsBytes: number;
    otherCachesBytes: number;
  };
  /** True when any folder could not be read in full, so totals are lower bounds. */
  incomplete: boolean;
}

export interface TempUsage {
  /** Matched top-level entries, capped by MAX_TEMP_ENTRIES. */
  entryCount: number;
  bytes: number;
}

export const STORAGE_PROVIDERS = ['meta', 'local', 'antigravity', 'grok', 'kimi'] as const;
export type StorageProvider = typeof STORAGE_PROVIDERS[number];
export const isStorageProvider = (value: unknown): value is StorageProvider =>
  (STORAGE_PROVIDERS as readonly unknown[]).includes(value);

export interface ProviderUsage {
  provider: StorageProvider;
  sessionCount: number;
  /** Conversations and what belongs to them. */
  sessionsBytes: number;
  /** Everything else the provider keeps (binaries, caches, config). */
  otherBytes: number;
}

export interface CleanupPreview {
  token: string;
  olderThanDays: number;
  count: number;
  bytes: number;
  examples: Array<{ title: string; bytes: number }>;
}

export interface CleanupResult {
  removedCount: number;
  skippedCount: number;
  failedCount: number;
  freedBytes: number;
}

/** Providers whose inactive sessions Cortex can delete. Antigravity is display-only: its engine has no delete. */
export const CLEANUP_PROVIDERS = ['claude', 'codex', 'meta', 'local', 'grok', 'kimi'] as const;
export type CleanupProvider = typeof CLEANUP_PROVIDERS[number];
export const isCleanupProvider = (value: unknown): value is CleanupProvider =>
  (CLEANUP_PROVIDERS as readonly unknown[]).includes(value);

export const CLEANUP_WINDOWS_DAYS = [30, 60, 90] as const;
export type CleanupWindowDays = typeof CLEANUP_WINDOWS_DAYS[number];

/** Temp leftovers go stale in hours, not months, so this group has its own shorter windows. */
export const TEMP_CLEANUP_WINDOWS_DAYS = [1, 7, 30] as const;
export type TempCleanupWindowDays = typeof TEMP_CLEANUP_WINDOWS_DAYS[number];
export const isTempCleanupWindow = (value: unknown): value is TempCleanupWindowDays =>
  (TEMP_CLEANUP_WINDOWS_DAYS as readonly unknown[]).includes(value);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** The renderer re-validates the response, as Claude's does, instead of trusting the route. */
export function isStorageUsage(value: unknown): value is StorageUsage {
  if (!isObj(value) || !isNum(value.computedAt) || typeof value.incomplete !== 'boolean') return false;
  const { code, codex, models, runtime, app, providers } = value;
  if (providers !== undefined && !(Array.isArray(providers) && providers.length <= STORAGE_PROVIDERS.length
    && providers.every((p) => isObj(p) && isStorageProvider(p.provider) && isNum(p.sessionCount) && isNum(p.sessionsBytes) && isNum(p.otherBytes)))) return false;
  if (models !== undefined && !(isObj(models) && isNum(models.modelCount) && isNum(models.hfBytes) && isNum(models.ollamaBytes) && isNum(models.otherBytes))) return false;
  if (codex !== undefined && !(isObj(codex) && isNum(codex.sessionCount) && isNum(codex.sessionsBytes) && isNum(codex.otherBytes))) return false;
  if (value.temp !== undefined && !(isObj(value.temp) && isNum(value.temp.entryCount) && isNum(value.temp.bytes))) return false;
  if (code !== undefined && !(isObj(code) && isNum(code.sessionCount) && isNum(code.transcriptsBytes) && isNum(code.recordsBytes))) return false;
  if (!(isObj(runtime) && isNum(runtime.claudeCodeVersionCount) && isNum(runtime.claudeCodeBytes)
    && isNum(runtime.appsBytes) && isNum(runtime.voiceBytes) && isNum(runtime.otherBytes))) return false;
  if (runtime.apps !== undefined && !(Array.isArray(runtime.apps) && runtime.apps.length <= 100
    && runtime.apps.every((a) => isObj(a) && typeof a.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(a.id) && isNum(a.bytes)))) return false;
  if (app !== undefined && !(isObj(app) && isNum(app.webCacheBytes) && isNum(app.browserPanesBytes)
    && isNum(app.logsBytes) && isNum(app.otherCachesBytes))) return false;
  return true;
}

export function isCleanupPreview(value: unknown): value is CleanupPreview {
  return isObj(value) && typeof value.token === 'string' && isNum(value.olderThanDays) && isNum(value.count)
    && isNum(value.bytes) && Array.isArray(value.examples)
    && value.examples.every((e) => isObj(e) && typeof e.title === 'string' && isNum(e.bytes));
}

export function isCleanupResult(value: unknown): value is CleanupResult {
  return isObj(value) && isNum(value.removedCount) && isNum(value.skippedCount)
    && isNum(value.failedCount) && isNum(value.freedBytes);
}
